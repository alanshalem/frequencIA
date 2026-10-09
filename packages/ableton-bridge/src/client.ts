import { randomUUID } from 'node:crypto';
import { createConnection, type Socket } from 'node:net';

import { z } from 'zod';

import { AbletonError } from './errors.js';
import {
  commands,
  isCommandName,
  type CommandName,
  type CommandParams,
  type CommandResult,
  type HelloResult,
} from './protocol/commands.js';
import { PROTOCOL_VERSION, responseSchema } from './protocol/envelope.js';

export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 9877;
// Mayor que el timeout del Remote Script (10 s), para que llegue primero su TIMEOUT.
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
const DEFAULT_CONNECT_TIMEOUT_MS = 3_000;

export interface AbletonClientOptions {
  port: number;
  host?: string;
  token?: string | undefined;
  requestTimeoutMs?: number;
  connectTimeoutMs?: number;
}

export interface CallOptions {
  signal?: AbortSignal | undefined;
  timeoutMs?: number | undefined;
}

interface PendingRequest {
  resolve: (result: unknown) => void;
  reject: (error: AbletonError) => void;
}

/**
 * Cliente JSON-lines del Remote Script. Conecta (y reconecta) de forma perezosa:
 * cada llamada asegura la conexión y el `hello` inicial con el token.
 */
export class AbletonClient {
  readonly #host: string;
  readonly #port: number;
  readonly #token: string | undefined;
  readonly #requestTimeoutMs: number;
  readonly #connectTimeoutMs: number;
  readonly #pending = new Map<string, PendingRequest>();
  #socket: Socket | null = null;
  #hello: HelloResult | null = null;
  #connecting: Promise<HelloResult> | null = null;
  #buffer = '';
  #lastServerError: string | null = null;

  constructor(options: AbletonClientOptions) {
    this.#host = options.host ?? DEFAULT_HOST;
    this.#port = options.port;
    this.#token = options.token;
    this.#requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.#connectTimeoutMs = options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
  }

  /** Resultado del último `hello`, o null si no hay conexión. */
  get hello(): HelloResult | null {
    return this.#hello;
  }

  async connect(): Promise<HelloResult> {
    if (this.#socket !== null && this.#hello !== null) return this.#hello;
    this.#connecting ??= this.#open().finally(() => {
      this.#connecting = null;
    });
    return this.#connecting;
  }

  async call<C extends CommandName>(
    cmd: C,
    params: CommandParams<C>,
    options?: CallOptions,
  ): Promise<CommandResult<C>> {
    return (await this.callRaw(cmd, params, options)) as CommandResult<C>;
  }

  /**
   * Versión sin tipos (por ejemplo, para `bridge:call`). Si el comando es conocido, igual
   * valida el resultado contra su schema; si no, lo devuelve tal cual.
   */
  async callRaw(cmd: string, params: object, options?: CallOptions): Promise<unknown> {
    await this.connect();
    const raw = await this.#send(cmd, params, options);
    return isCommandName(cmd) ? parseResult(cmd, raw) : raw;
  }

  close(): void {
    this.#socket?.destroy();
    this.#disconnected('client closed');
  }

  async #open(): Promise<HelloResult> {
    const socket = await this.#openSocket();
    this.#socket = socket;
    try {
      const raw = await this.#send(
        'hello',
        this.#token === undefined ? {} : { token: this.#token },
      );
      this.#hello = parseResult('hello', raw);
      return this.#hello;
    } catch (error) {
      socket.destroy();
      throw error;
    }
  }

  #openSocket(): Promise<Socket> {
    const address = `${this.#host}:${String(this.#port)}`;
    return new Promise((resolve, reject) => {
      const socket = createConnection({ host: this.#host, port: this.#port });
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new AbletonError('CONNECTION', `timed out connecting to Ableton at ${address}`));
      }, this.#connectTimeoutMs);

      socket.setEncoding('utf8');
      socket.setNoDelay(true);
      socket.once('connect', () => {
        clearTimeout(timer);
        this.#buffer = '';
        this.#lastServerError = null;
        resolve(socket);
      });
      socket.on('error', (error) => {
        clearTimeout(timer);
        reject(
          new AbletonError(
            'CONNECTION',
            `cannot reach Ableton at ${address} (${error.message}). ` +
              'Is Live open with the FrequencIA control surface enabled?',
          ),
        );
      });
      socket.on('data', (chunk: string) => {
        this.#onData(chunk);
      });
      socket.on('close', () => {
        if (this.#socket !== socket) return;
        const detail = this.#lastServerError === null ? '' : `: ${this.#lastServerError}`;
        this.#disconnected(`connection to Ableton closed${detail}`);
      });
    });
  }

  #send(cmd: string, params: object, options?: CallOptions): Promise<unknown> {
    const socket = this.#socket;
    if (socket === null) {
      return Promise.reject(new AbletonError('CONNECTION', 'not connected to Ableton'));
    }
    const id = randomUUID();
    const timeoutMs = options?.timeoutMs ?? this.#requestTimeoutMs;
    const signal = options?.signal;

    return new Promise((resolve, reject) => {
      const settle = (): void => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        this.#pending.delete(id);
      };
      const onAbort = (): void => {
        settle();
        reject(new AbletonError('ABORTED', `${cmd} was aborted; Live may still execute it`));
      };
      const timer = setTimeout(() => {
        settle();
        reject(new AbletonError('TIMEOUT', `${cmd} got no response after ${String(timeoutMs)} ms`));
      }, timeoutMs);

      if (signal?.aborted) {
        onAbort();
        return;
      }
      signal?.addEventListener('abort', onAbort, { once: true });
      this.#pending.set(id, {
        resolve: (result) => {
          settle();
          resolve(result);
        },
        reject: (error) => {
          settle();
          reject(error);
        },
      });
      socket.write(`${JSON.stringify({ v: PROTOCOL_VERSION, id, cmd, params })}\n`);
    });
  }

  #onData(chunk: string): void {
    this.#buffer += chunk;
    let newline = this.#buffer.indexOf('\n');
    while (newline !== -1) {
      const line = this.#buffer.slice(0, newline).trim();
      this.#buffer = this.#buffer.slice(newline + 1);
      if (line !== '') this.#onLine(line);
      newline = this.#buffer.indexOf('\n');
    }
  }

  #onLine(line: string): void {
    let data: unknown;
    try {
      data = JSON.parse(line);
    } catch {
      return; // línea que no es JSON: no se puede correlacionar con ningún request
    }
    const parsed = responseSchema.safeParse(data);
    if (!parsed.success) {
      const id = z.object({ id: z.string() }).safeParse(data).data?.id;
      const message = `response does not match the protocol: ${z.prettifyError(parsed.error)}`;
      if (id !== undefined)
        this.#pending.get(id)?.reject(new AbletonError('INVALID_RESPONSE', message));
      return;
    }
    const response = parsed.data;
    if (response.id === null) {
      // Error sin id (por ejemplo "too many clients"): lo guardamos para explicar el corte.
      if (!response.ok) this.#lastServerError = response.error.message;
      return;
    }
    const pending = this.#pending.get(response.id);
    if (pending === undefined) return; // respuesta tardía de un request con timeout o abortado
    if (response.ok) pending.resolve(response.result);
    else pending.reject(new AbletonError(response.error.code, response.error.message));
  }

  #disconnected(reason: string): void {
    this.#socket = null;
    this.#hello = null;
    for (const pending of [...this.#pending.values()]) {
      pending.reject(new AbletonError('CONNECTION', reason));
    }
  }
}

function parseResult<C extends CommandName>(cmd: C, raw: unknown): CommandResult<C> {
  const parsed = commands[cmd].result.safeParse(raw);
  if (!parsed.success) {
    throw new AbletonError(
      'INVALID_RESPONSE',
      `${cmd} returned an unexpected result: ${z.prettifyError(parsed.error)}`,
    );
  }
  return parsed.data as CommandResult<C>;
}

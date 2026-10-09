import {
  AbletonClient,
  BridgeAbletonGateway,
  readScriptConfig,
  remoteScriptDir,
  resolveConnectionOptions,
  type AbletonClientOptions,
} from '@frequencia/ableton-bridge';
import type { AbletonGateway } from '@frequencia/core';

import type { LiveStatus } from '../../shared/ipc';

const DEFAULT_POLL_MS = 4000;

export interface LiveServiceOptions {
  /** User Library configurada (de ahí salen puerto y token), o null para autodetectar. */
  userLibrary: () => string | null;
  emit: (status: LiveStatus) => void;
  pollMs?: number;
  /** Para tests: conexión fija en vez de leer frequencia.json. */
  connection?: AbletonClientOptions;
}

/**
 * Conexión con Live para la app: un cliente compartido (se reconecta solo), un gateway para
 * el agente y un polling liviano para el panel de estado.
 */
export class LiveService {
  readonly #options: LiveServiceOptions;
  #client: AbletonClient | null = null;
  #clientKey = '';
  #timer: NodeJS.Timeout | null = null;
  #last: LiveStatus = { connected: false, hello: null, session: null, error: null };

  constructor(options: LiveServiceOptions) {
    this.#options = options;
  }

  get status(): LiveStatus {
    return this.#last;
  }

  start(): void {
    void this.refresh();
    this.#timer = setInterval(() => void this.refresh(), this.#options.pollMs ?? DEFAULT_POLL_MS);
    this.#timer.unref();
  }

  stop(): void {
    if (this.#timer !== null) clearInterval(this.#timer);
    this.#timer = null;
    this.#client?.close();
    this.#client = null;
  }

  /** Tras instalar el script o cambiar de User Library (puede cambiar el token). */
  reset(): void {
    this.#client?.close();
    this.#client = null;
    this.#clientKey = '';
  }

  async gateway(): Promise<AbletonGateway> {
    return new BridgeAbletonGateway(await this.#ensureClient());
  }

  async refresh(): Promise<LiveStatus> {
    try {
      const client = await this.#ensureClient();
      const hello = await client.connect();
      const session = await new BridgeAbletonGateway(client).getSessionInfo();
      const { major, minor, bugfix } = hello.live_version;
      this.#publish({
        connected: true,
        hello: {
          liveVersion: `${String(major)}.${String(minor)}.${String(bugfix)}`,
          scriptVersion: hello.script_version,
          capabilities: hello.capabilities,
        },
        session,
        error: null,
      });
    } catch (error) {
      this.#publish({
        connected: false,
        hello: null,
        session: null,
        error: (error as Error).message,
      });
    }
    return this.#last;
  }

  async undo(): Promise<boolean> {
    const undone = await (await this.gateway()).undo();
    void this.refresh();
    return undone;
  }

  #publish(status: LiveStatus): void {
    this.#last = status;
    this.#options.emit(status);
  }

  async #ensureClient(): Promise<AbletonClient> {
    const options = this.#options.connection ?? (await this.#connectionOptions());
    const key = `${String(options.port)}:${options.token ?? ''}`;
    if (this.#client === null || key !== this.#clientKey) {
      this.#client?.close();
      this.#client = new AbletonClient(options);
      this.#clientKey = key;
    }
    return this.#client;
  }

  async #connectionOptions(): Promise<AbletonClientOptions> {
    const userLibrary = this.#options.userLibrary();
    if (userLibrary === null) return resolveConnectionOptions();
    const config = await readScriptConfig(remoteScriptDir(userLibrary));
    return resolveConnectionOptions({ port: config?.port, token: config?.token, userLibrary });
  }
}

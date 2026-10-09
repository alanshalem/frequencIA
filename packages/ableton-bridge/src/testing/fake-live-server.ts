import { createServer, type Server, type Socket } from 'node:net';

import type { Request } from '../protocol/envelope.js';

export type Reply = (message: object) => void;
export type RequestHandler = (request: Request, reply: Reply, socket: Socket) => void;

export const HELLO_RESULT = {
  live_version: { major: 12, minor: 2, bugfix: 5 },
  script_version: '0.1.0',
  protocol_version: 1,
  capabilities: ['extended_notes', 'undo_steps'],
  commands: ['hello', 'set_tempo'],
};

export function ok(request: Request, result: unknown): object {
  return { v: 1, id: request.id, ok: true, result };
}

export function error(request: Request, code: string, message: string): object {
  return { v: 1, id: request.id, ok: false, error: { code, message } };
}

/** Servidor JSON-lines que imita al Remote Script, para tests del cliente. */
export class FakeLiveServer {
  readonly requests: Request[] = [];
  connections = 0;
  readonly #server: Server;
  readonly #sockets = new Set<Socket>();

  private constructor(handler: RequestHandler) {
    this.#server = createServer((socket) => {
      this.connections += 1;
      this.#sockets.add(socket);
      socket.on('close', () => this.#sockets.delete(socket));
      socket.on('error', () => undefined);
      let buffer = '';
      socket.setEncoding('utf8');
      socket.on('data', (chunk: string) => {
        buffer += chunk;
        let newline = buffer.indexOf('\n');
        while (newline !== -1) {
          const request = JSON.parse(buffer.slice(0, newline)) as Request;
          buffer = buffer.slice(newline + 1);
          this.requests.push(request);
          handler(request, (message) => socket.write(`${JSON.stringify(message)}\n`), socket);
          newline = buffer.indexOf('\n');
        }
      });
    });
  }

  static async start(handler: RequestHandler): Promise<FakeLiveServer> {
    const fake = new FakeLiveServer(handler);
    await new Promise<void>((resolve) => fake.#server.listen(0, '127.0.0.1', resolve));
    return fake;
  }

  get port(): number {
    const address = this.#server.address();
    if (address === null || typeof address === 'string') throw new Error('server not listening');
    return address.port;
  }

  commandsReceived(): string[] {
    return this.requests.map((request) => request.cmd);
  }

  dropConnections(): void {
    for (const socket of this.#sockets) socket.destroy();
  }

  async close(): Promise<void> {
    this.dropConnections();
    await new Promise<void>((resolve) =>
      this.#server.close(() => {
        resolve();
      }),
    );
  }
}

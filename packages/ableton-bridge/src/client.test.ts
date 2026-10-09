import { afterEach, describe, expect, it } from 'vitest';

import { AbletonClient, type AbletonClientOptions } from './client.js';
import { AbletonError } from './errors.js';
import type { Request } from './protocol/envelope.js';
import {
  error,
  FakeLiveServer,
  HELLO_RESULT,
  ok,
  type Reply,
  type RequestHandler,
} from './testing/fake-live-server.js';

const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** Responde hello y delega el resto en `handler`. */
async function startServer(handler: RequestHandler = () => undefined): Promise<FakeLiveServer> {
  const server = await FakeLiveServer.start((request, reply, socket) => {
    if (request.cmd === 'hello') reply(ok(request, HELLO_RESULT));
    else handler(request, reply, socket);
  });
  cleanups.push(() => server.close());
  return server;
}

function connect(
  server: FakeLiveServer,
  options: Partial<AbletonClientOptions> = {},
): AbletonClient {
  const client = new AbletonClient({ port: server.port, ...options });
  cleanups.push(() => {
    client.close();
  });
  return client;
}

async function rejection(promise: Promise<unknown>): Promise<AbletonError> {
  const result = await promise.then(
    () => new Error('expected a rejection'),
    (reason: unknown) => reason,
  );
  if (!(result instanceof AbletonError)) throw result;
  return result;
}

describe('AbletonClient', () => {
  it('sends hello with the token on connect and exposes the result', async () => {
    const server = await startServer();
    const client = connect(server, { token: 'secret-token-123456' });

    const hello = await client.connect();

    expect(hello.live_version.major).toBe(12);
    expect(server.requests[0]).toMatchObject({
      v: 1,
      cmd: 'hello',
      params: { token: 'secret-token-123456' },
    });
  });

  it('omits the token when none is configured', async () => {
    const server = await startServer();
    await connect(server).connect();
    expect(server.requests[0]?.params).toEqual({});
  });

  it('calls a command and validates its result', async () => {
    const server = await startServer((request, reply) => {
      reply(ok(request, { tempo: 128 }));
    });
    const client = connect(server);

    await expect(client.call('set_tempo', { tempo: 128 })).resolves.toEqual({ tempo: 128 });
    expect(server.commandsReceived()).toEqual(['hello', 'set_tempo']);
  });

  it('matches out-of-order responses by id', async () => {
    const held: { request: Request; reply: Reply }[] = [];
    const server = await startServer((request, reply) => {
      held.push({ request, reply });
      if (held.length === 2) {
        for (const { request: r, reply: send } of held.reverse()) {
          send(ok(r, { track_index: r.params.index, name: String(r.params.name) }));
        }
      }
    });
    const client = connect(server);

    const [first, second] = await Promise.all([
      client.call('create_midi_track', { index: 0, name: 'A' }),
      client.call('create_midi_track', { index: 1, name: 'B' }),
    ]);

    expect(first).toEqual({ track_index: 0, name: 'A' });
    expect(second).toEqual({ track_index: 1, name: 'B' });
  });

  it('handles a response split across chunks and two responses in one chunk', async () => {
    const lines: string[] = [];
    const server = await startServer((request, _reply, socket) => {
      lines.push(`${JSON.stringify(ok(request, { tempo: request.params.tempo }))}
`);
      if (lines.length < 2) return;
      const [first = '', second = ''] = lines;
      socket.write(first.slice(0, 7));
      setTimeout(() => socket.write(first.slice(7) + second), 10);
    });
    const client = connect(server);

    await expect(
      Promise.all([
        client.call('set_tempo', { tempo: 100 }),
        client.call('set_tempo', { tempo: 101 }),
      ]),
    ).resolves.toEqual([{ tempo: 100 }, { tempo: 101 }]);
  });

  it('rejects with the protocol error code and message', async () => {
    const server = await startServer((request, reply) => {
      reply(error(request, 'NOT_FOUND', 'track 9 does not exist'));
    });
    const failure = await rejection(
      connect(server).call('add_notes', {
        track_index: 9,
        scene_index: 0,
        notes: [{ pitch: 60, start_time: 0, duration: 1 }],
      }),
    );
    expect(failure.code).toBe('NOT_FOUND');
    expect(failure.message).toBe('track 9 does not exist');
  });

  it('rejects results that do not match the command schema', async () => {
    const server = await startServer((request, reply) => {
      reply(ok(request, { bpm: 120 }));
    });
    const failure = await rejection(connect(server).call('set_tempo', { tempo: 120 }));
    expect(failure.code).toBe('INVALID_RESPONSE');
  });

  it('times out, ignores the late response and stays usable', async () => {
    let calls = 0;
    const server = await startServer((request, reply) => {
      calls += 1;
      if (calls === 1)
        setTimeout(() => {
          reply(ok(request, { tempo: 1 }));
        }, 80);
      else reply(ok(request, { tempo: 2 }));
    });
    const client = connect(server, { requestTimeoutMs: 30 });

    const failure = await rejection(client.call('set_tempo', { tempo: 120 }));
    expect(failure.code).toBe('TIMEOUT');
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect(client.call('set_tempo', { tempo: 120 })).resolves.toEqual({ tempo: 2 });
  });

  it('aborts a pending call with an AbortSignal', async () => {
    const server = await startServer();
    const client = connect(server);
    const controller = new AbortController();

    const pending = client.call('set_tempo', { tempo: 120 }, { signal: controller.signal });
    setTimeout(() => {
      controller.abort();
    }, 10);

    expect((await rejection(pending)).code).toBe('ABORTED');
  });

  it('reports a connection error when Live is not listening', async () => {
    const server = await startServer();
    const port = server.port;
    await server.close();
    const failure = await rejection(new AbletonClient({ port }).connect());
    expect(failure.code).toBe('CONNECTION');
    expect(failure.message).toContain(`127.0.0.1:${String(port)}`);
  });

  it('rejects pending calls when the connection drops and reconnects on the next call', async () => {
    let drop = true;
    const server = await startServer((request, reply, socket) => {
      if (drop) {
        drop = false;
        socket.destroy();
      } else {
        reply(ok(request, { tempo: 99 }));
      }
    });
    const client = connect(server);

    expect((await rejection(client.call('set_tempo', { tempo: 99 }))).code).toBe('CONNECTION');
    await expect(client.call('set_tempo', { tempo: 99 })).resolves.toEqual({ tempo: 99 });
    expect(server.connections).toBe(2);
    expect(server.commandsReceived()).toEqual(['hello', 'set_tempo', 'hello', 'set_tempo']);
  });

  it('surfaces UNAUTHORIZED from hello', async () => {
    const server = await FakeLiveServer.start((request, reply, socket) => {
      reply(error(request, 'UNAUTHORIZED', 'send hello with a valid token first'));
      socket.end();
    });
    cleanups.push(() => server.close());
    const failure = await rejection(connect(server, { token: 'wrong-token-1234567' }).connect());
    expect(failure.code).toBe('UNAUTHORIZED');
  });

  it('includes an unsolicited server error in the disconnect message', async () => {
    const server = await FakeLiveServer.start((_request, _reply, socket) => {
      socket.end(
        `${JSON.stringify({ v: 1, id: null, ok: false, error: { code: 'INTERNAL', message: 'too many clients' } })}\n`,
      );
    });
    cleanups.push(() => server.close());
    const failure = await rejection(connect(server).connect());
    expect(failure.code).toBe('CONNECTION');
    expect(failure.message).toContain('too many clients');
  });

  it('shares one connection between concurrent first calls', async () => {
    const server = await startServer((request, reply) => {
      reply(ok(request, { tempo: 120 }));
    });
    const client = connect(server);
    await Promise.all([
      client.call('set_tempo', { tempo: 120 }),
      client.call('set_tempo', { tempo: 120 }),
    ]);
    expect(server.connections).toBe(1);
  });

  it('callRaw sends arbitrary commands without result validation', async () => {
    const server = await startServer((request, reply) => {
      reply(ok(request, { anything: true }));
    });
    await expect(connect(server).callRaw('future_command', { x: 1 })).resolves.toEqual({
      anything: true,
    });
  });
});

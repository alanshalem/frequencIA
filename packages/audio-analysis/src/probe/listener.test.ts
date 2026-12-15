import { createSocket } from 'node:dgram';

import { afterEach, describe, expect, it } from 'vitest';

import { ProbeListener } from './listener.js';

const pad = (buffer: Buffer): Buffer => {
  const out = Buffer.alloc(Math.ceil((buffer.length + 1) / 4) * 4);
  buffer.copy(out);
  return out;
};
const int = (value: number): Buffer => {
  const out = Buffer.alloc(4);
  out.writeInt32BE(value);
  return out;
};
const float = (value: number): Buffer => {
  const out = Buffer.alloc(4);
  out.writeFloatBE(value);
  return out;
};

function datagram(probeId: number, rmsDb: number, clipped = 0): Buffer {
  return Buffer.concat([
    pad(Buffer.from('/frequencia/probe')),
    pad(Buffer.from(',ifffif')),
    int(probeId),
    float(-3),
    float(rmsDb),
    float(-2),
    int(clipped),
    float(0.9),
  ]);
}

function send(port: number, buffer: Buffer): Promise<void> {
  const socket = createSocket('udp4');
  return new Promise((resolve, reject) => {
    socket.send(buffer, port, '127.0.0.1', (error) => {
      socket.close();
      if (error === null) resolve();
      else reject(error);
    });
  });
}

/** Deja pasar el event loop hasta que el listener haya procesado lo enviado. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 50));

let listener: ProbeListener | undefined;
afterEach(async () => {
  await listener?.close();
  listener = undefined;
});

describe('ProbeListener', () => {
  it('binds to loopback once and returns the same port every time', async () => {
    listener = new ProbeListener();
    const port = await listener.ensureListening();
    expect(port).toBeGreaterThan(0);
    await expect(listener.ensureListening()).resolves.toBe(port);
  });

  it('collects the decoded samples that arrive while collecting and ignores garbage', async () => {
    const instance = new ProbeListener({
      wait: async () => {
        const port = await instance.ensureListening();
        await send(port, datagram(1, -20));
        await send(port, Buffer.from('not osc'));
        await send(port, datagram(2, -14, 5));
        await settle();
      },
    });
    listener = instance;
    const samples = await instance.collect(1);
    expect(
      samples.map((s) => ({ ...s, correlation: Math.round(s.correlation * 100) / 100 })),
    ).toEqual([
      {
        probeId: 1,
        peakDb: -3,
        rmsDb: -20,
        truePeakDb: -2,
        clipped: 0,
        correlation: 0.9,
      },
      {
        probeId: 2,
        peakDb: -3,
        rmsDb: -14,
        truePeakDb: -2,
        clipped: 5,
        correlation: 0.9,
      },
    ]);
  });

  it('does not keep samples from before collect() started', async () => {
    listener = new ProbeListener({ wait: () => settle() });
    const port = await listener.ensureListening();
    await send(port, datagram(9, -1));
    await settle();
    await expect(listener.collect(0.1)).resolves.toEqual([]);
  });

  it('waits the requested seconds', async () => {
    const waited: number[] = [];
    listener = new ProbeListener({
      wait: (ms) => {
        waited.push(ms);
        return Promise.resolve();
      },
    });
    await listener.collect(2.5);
    expect(waited).toEqual([2500]);
  });

  it('can be closed and used again on a new socket', async () => {
    listener = new ProbeListener();
    await listener.ensureListening();
    await listener.close();
    const port = await listener.ensureListening();
    expect(port).toBeGreaterThan(0);
    await listener.close();
    await listener.close();
  });
});

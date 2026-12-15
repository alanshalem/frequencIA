import { describe, expect, it } from 'vitest';

import { decodeOsc, decodeProbeMessage, OscDecodeError } from './osc.js';

const pad = (buffer: Buffer): Buffer => {
  const size = Math.ceil((buffer.length + 1) / 4) * 4;
  const out = Buffer.alloc(size);
  buffer.copy(out);
  return out;
};
const str = (text: string): Buffer => pad(Buffer.from(text, 'utf8'));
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

function probeMessage(tags: string, ...args: Buffer[]): Buffer {
  return Buffer.concat([str('/frequencia/probe'), str(tags), ...args]);
}

describe('decodeOsc', () => {
  it('decodes ifffif the way Max udpsend sends the probe message', () => {
    const buffer = probeMessage(
      ',ifffif',
      int(7),
      float(-6.5),
      float(-18.25),
      float(-5.75),
      int(3),
      float(0.5),
    );
    expect(decodeOsc(buffer)).toEqual({
      address: '/frequencia/probe',
      args: [7, -6.5, -18.25, -5.75, 3, 0.5],
    });
  });

  it('decodes strings, doubles, int64, booleans and nil, and respects 4-byte padding', () => {
    const double = Buffer.alloc(8);
    double.writeDoubleBE(1.5);
    const long = Buffer.alloc(8);
    long.writeBigInt64BE(-5n);
    expect(
      decodeOsc(Buffer.concat([str('/x'), str(',sdhTFN'), str('abc'), double, long])).args,
    ).toEqual(['abc', 1.5, -5, true, false, null]);
  });

  it('treats a message without type tags as having no arguments', () => {
    expect(decodeOsc(str('/x'))).toEqual({ address: '/x', args: [] });
  });

  it.each([
    ['empty', Buffer.alloc(0)],
    ['not an address', str('hello')],
    ['truncated args', probeMessage(',ii', int(1))],
    ['unterminated string', Buffer.from('/frequencia')],
    ['unknown type tag', probeMessage(',z')],
    ['bundle', Buffer.concat([str('#bundle'), Buffer.alloc(8)])],
  ])('throws OscDecodeError on %s', (_name, buffer) => {
    expect(() => decodeOsc(buffer)).toThrow(OscDecodeError);
  });
});

describe('decodeProbeMessage', () => {
  it('maps the six arguments to a ProbeSample', () => {
    const buffer = probeMessage(
      ',ifffif',
      int(2),
      float(-3),
      float(-12),
      float(-2.5),
      int(0),
      float(-1),
    );
    expect(decodeProbeMessage(buffer)).toEqual({
      probeId: 2,
      peakDb: -3,
      rmsDb: -12,
      truePeakDb: -2.5,
      clipped: 0,
      correlation: -1,
    });
  });

  it('accepts floats where ints are expected (Max may send a float id or count)', () => {
    const buffer = probeMessage(
      ',fffffff'.slice(0, 7),
      float(4),
      float(0),
      float(0),
      float(0),
      float(2),
      float(1),
    );
    expect(decodeProbeMessage(buffer)).toMatchObject({ probeId: 4, clipped: 2 });
  });

  it('returns null for other addresses, wrong arity, non-numbers or garbage', () => {
    expect(decodeProbeMessage(Buffer.concat([str('/other'), str(',i'), int(1)]))).toBeNull();
    expect(decodeProbeMessage(probeMessage(',iff', int(1), float(0), float(0)))).toBeNull();
    expect(
      decodeProbeMessage(
        probeMessage(',sfffif', str('a'), float(0), float(0), float(0), int(0), float(0)),
      ),
    ).toBeNull();
    expect(decodeProbeMessage(Buffer.from('garbage'))).toBeNull();
  });
});

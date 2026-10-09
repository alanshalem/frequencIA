import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { aiffToWav } from './aiff.js';

/** AIFF (o AIFF-C) mínimo con las muestras dadas. */
function aiff(
  samples: number[],
  options: { bits?: 8 | 16 | 24; channels?: number; sowt?: boolean } = {},
): Buffer {
  const bits = options.bits ?? 16;
  const channels = options.channels ?? 1;
  const bytes = bits / 8;
  const aifc = options.sowt === true;
  const comm = Buffer.alloc(aifc ? 30 : 26);
  comm.write('COMM', 0);
  comm.writeUInt32BE(aifc ? 22 : 18, 4);
  comm.writeUInt16BE(channels, 8);
  comm.writeUInt32BE(samples.length / channels, 10);
  comm.writeUInt16BE(bits, 14);
  Buffer.from([0x40, 0x0e, 0xac, 0x44, 0, 0, 0, 0, 0, 0]).copy(comm, 16);
  if (aifc) comm.write('sowt', 26);
  const data = Buffer.alloc(samples.length * bytes);
  samples.forEach((value, i) => {
    if (aifc) data.writeIntLE(value, i * bytes, bytes);
    else data.writeIntBE(value, i * bytes, bytes);
  });
  const ssnd = Buffer.alloc(16);
  ssnd.write('SSND', 0);
  ssnd.writeUInt32BE(8 + data.length, 4);
  const body = Buffer.concat([comm, ssnd, data]);
  const form = Buffer.alloc(12);
  form.write('FORM', 0);
  form.writeUInt32BE(4 + body.length, 4);
  form.write(aifc ? 'AIFC' : 'AIFF', 8);
  return Buffer.concat([form, body]);
}

function wavSamples(wav: Buffer, bytes: number): number[] {
  const data = wav.subarray(44);
  return Array.from({ length: data.length / bytes }, (_, i) => data.readIntLE(i * bytes, bytes));
}

describe('aiffToWav', () => {
  it('converts 16-bit big-endian PCM to a little-endian WAV', () => {
    const wav = aiffToWav(aiff([1, -2, 300, -32768]));
    expect(wav?.toString('latin1', 0, 4)).toBe('RIFF');
    expect(wav?.readUInt32LE(24)).toBe(44100);
    expect(wav?.readUInt16LE(34)).toBe(16);
    expect(wavSamples(wav ?? Buffer.alloc(44), 2)).toEqual([1, -2, 300, -32768]);
  });

  it('handles stereo 24-bit and AIFF-C sowt (already little-endian)', () => {
    const stereo = aiffToWav(aiff([100000, -100000, 5, -5], { bits: 24, channels: 2 }));
    expect(stereo?.readUInt16LE(22)).toBe(2);
    expect(wavSamples(stereo ?? Buffer.alloc(44), 3)).toEqual([100000, -100000, 5, -5]);
    expect(wavSamples(aiffToWav(aiff([7, -7], { sowt: true })) ?? Buffer.alloc(44), 2)).toEqual([
      7, -7,
    ]);
  });

  it('turns signed 8-bit into the unsigned 8-bit WAV expects', () => {
    const wav = aiffToWav(aiff([0, -128, 127], { bits: 8 }));
    expect([...(wav ?? Buffer.alloc(44)).subarray(44)]).toEqual([128, 0, 255]);
  });

  it('returns null for anything else', () => {
    expect(aiffToWav(Buffer.from('RIFF....WAVE'))).toBeNull();
    expect(aiffToWav(Buffer.alloc(4))).toBeNull();
  });

  it.runIf(process.platform === 'win32')(
    'converts a real AIFF from the Ableton Core Library',
    () => {
      const path =
        'C:/ProgramData/Ableton/Live 12 Suite/Resources/Core Library/Samples/Loops/Drums/Full/Deep House 120 bpm.aif';
      let file: Buffer;
      try {
        file = readFileSync(path);
      } catch {
        return;
      }
      const wav = aiffToWav(file);
      expect(wav?.toString('latin1', 8, 12)).toBe('WAVE');
      expect(wav?.readUInt32LE(24)).toBe(44100);
    },
  );
});

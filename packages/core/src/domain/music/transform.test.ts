import { describe, expect, it } from 'vitest';

import type { Note } from '../model.js';
import { euclidean, quantizeNotes, transposeNotes } from './transform.js';

const pattern = (bits: boolean[]): string => bits.map((bit) => (bit ? 'x' : '.')).join('');

const note = (pitch: number, startTime: number): Note => ({
  pitch,
  startTime,
  duration: 0.25,
  velocity: 100,
  mute: false,
});

describe('euclidean (Bjorklund)', () => {
  it.each([
    [3, 8, 'x..x..x.'], // tresillo
    [5, 8, 'x.xx.xx.'], // cinquillo
    [2, 5, 'x.x..'],
    [3, 4, 'xxx.'],
    [4, 16, 'x...x...x...x...'], // four on the floor
    [7, 12, 'x.xx.x.xx.x.'],
    [5, 16, 'x..x..x..x..x...'],
    [0, 4, '....'],
    [4, 4, 'xxxx'],
    [1, 1, 'x'],
  ])('E(%i,%i) = %s', (pulses, steps, expected) => {
    expect(pattern(euclidean(pulses, steps))).toBe(expected);
  });

  it('keeps the number of pulses and spreads them evenly', () => {
    for (let steps = 1; steps <= 32; steps += 1) {
      for (let pulses = 1; pulses <= steps; pulses += 1) {
        const bits = euclidean(pulses, steps);
        expect(bits.filter(Boolean)).toHaveLength(pulses);
        const onsets = bits.flatMap((bit, i) => (bit ? [i] : []));
        const gaps = onsets.map((onset, i) => (onsets[i + 1] ?? (onsets[0] ?? 0) + steps) - onset);
        expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(1);
      }
    }
  });

  it('rotates left, also with negative or large rotations', () => {
    expect(pattern(euclidean(3, 8, 1))).toBe('..x..x.x');
    expect(pattern(euclidean(3, 8, -1))).toBe('.x..x..x');
    expect(pattern(euclidean(3, 8, 9))).toBe(pattern(euclidean(3, 8, 1)));
  });

  it('rejects impossible patterns', () => {
    expect(() => euclidean(5, 4)).toThrow(/pulses/);
    expect(() => euclidean(1, 0)).toThrow(/steps/);
    expect(() => euclidean(1.5, 4)).toThrow(/pulses/);
  });
});

describe('transposeNotes', () => {
  it('moves every pitch and keeps the rest', () => {
    expect(transposeNotes([note(60, 0), note(64, 1)], -12)).toEqual([note(48, 0), note(52, 1)]);
  });

  it('refuses to push notes out of MIDI range', () => {
    expect(() => transposeNotes([note(120, 0)], 12)).toThrow(/out of 0..127/);
  });
});

describe('quantizeNotes', () => {
  const loose = [note(36, 0.07), note(38, 0.98), note(42, 1.4)];

  it('snaps starts to the grid at full strength', () => {
    expect(quantizeNotes(loose, '1/16', 1).map((n) => n.startTime)).toEqual([0, 1, 1.5]);
  });

  it('moves part of the way with less strength', () => {
    const half = quantizeNotes(loose, '1/16', 0.5).map((n) => n.startTime);
    expect(half[0]).toBeCloseTo(0.035);
    expect(half[1]).toBeCloseTo(0.99);
  });

  it('supports triplet grids', () => {
    expect(quantizeNotes([note(60, 0.36)], '1/8T', 1)[0]?.startTime).toBeCloseTo(1 / 3);
  });

  it('keeps notes sorted after moving them', () => {
    const crossed = quantizeNotes([note(60, 0.13), note(62, 0.1)], '1/8', 1);
    expect(crossed.map((n) => n.pitch)).toEqual([60, 62]);
  });

  it('validates strength', () => {
    expect(() => quantizeNotes(loose, '1/16', 2)).toThrow(/strength/);
  });
});

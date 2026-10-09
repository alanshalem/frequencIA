import { describe, expect, it } from 'vitest';

import type { Note } from '../model.js';
import { DRUM_VOICES } from './drums.js';
import { noteNameToMidi } from './notes.js';
import { createRandom, jitter } from './random.js';
import { applySwing, clampVelocity, humanize, sortNotes } from './rhythm.js';

function note(startTime: number, overrides: Partial<Note> = {}): Note {
  return { pitch: 36, startTime, duration: 0.25, velocity: 100, mute: false, ...overrides };
}

describe('createRandom', () => {
  it('is deterministic for a seed and differs between seeds', () => {
    const a = createRandom(42);
    const b = createRandom(42);
    const c = createRandom(43);
    const seqA = [a(), a(), a()];
    expect([b(), b(), b()]).toEqual(seqA);
    expect([c(), c(), c()]).not.toEqual(seqA);
  });

  it('stays in [0, 1) and is roughly uniform', () => {
    const random = createRandom(7);
    const buckets = new Array<number>(10).fill(0);
    for (let i = 0; i < 10_000; i += 1) {
      const value = random();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
      buckets[Math.floor(value * 10)] = (buckets[Math.floor(value * 10)] ?? 0) + 1;
    }
    for (const count of buckets) expect(count).toBeGreaterThan(850);
  });

  it('jitter stays within ±amount', () => {
    const random = createRandom(1);
    for (let i = 0; i < 1000; i += 1) expect(Math.abs(jitter(random, 5))).toBeLessThanOrEqual(5);
  });
});

describe('DRUM_VOICES', () => {
  it.each([
    ['kick', 'C1'],
    ['rim', 'C#1'],
    ['snare', 'D1'],
    ['clap', 'D#1'],
    ['closedHat', 'F#1'],
    ['openHat', 'A#1'],
  ] as const)('%s is %s (Drum Rack / General MIDI)', (voice, name) => {
    expect(DRUM_VOICES[voice]).toBe(noteNameToMidi(name));
  });
});

describe('applySwing', () => {
  const straight = [0, 0.25, 0.5, 0.75, 1].map((start) => note(start));

  it('leaves notes untouched with amount 0', () => {
    expect(applySwing(straight, 0)).toEqual(straight);
  });

  it('delays only odd sixteenths, up to a triplet feel at 1', () => {
    const swung = applySwing(straight, 1).map((n) => n.startTime);
    expect(swung[0]).toBe(0);
    expect(swung[1]).toBeCloseTo(0.25 + 0.25 / 3);
    expect(swung[2]).toBe(0.5);
    expect(swung[3]).toBeCloseTo(0.75 + 0.25 / 3);
    expect(swung[4]).toBe(1);
  });

  it('ignores notes off the grid and does not mutate its input', () => {
    const input = [note(0.3)];
    expect(applySwing(input, 1)[0]?.startTime).toBe(0.3);
    applySwing(straight, 1);
    expect(straight[1]?.startTime).toBe(0.25);
  });

  it.each([-0.1, 1.1])('rejects amount %d', (amount) => {
    expect(() => applySwing(straight, amount)).toThrow(RangeError);
  });
});

describe('humanize', () => {
  const notes = Array.from({ length: 64 }, (_, i) => note(i * 0.25));

  it('is reproducible with the same seed and bounded', () => {
    const a = humanize(notes, { timing: 0.02, velocity: 10 }, createRandom(5));
    const b = humanize(notes, { timing: 0.02, velocity: 10 }, createRandom(5));
    expect(a).toEqual(b);
    a.forEach((n, i) => {
      expect(Math.abs(n.startTime - (notes[i]?.startTime ?? 0))).toBeLessThanOrEqual(0.02 + 1e-9);
      expect(Math.abs(n.velocity - 100)).toBeLessThanOrEqual(10);
      expect(Number.isInteger(n.velocity)).toBe(true);
    });
  });

  it('never moves notes before 0 nor velocity out of 1..127', () => {
    const extremes = [note(0, { velocity: 1 }), note(0.25, { velocity: 127 })];
    const out = humanize(extremes, { timing: 1, velocity: 50 }, createRandom(9));
    for (const n of out) {
      expect(n.startTime).toBeGreaterThanOrEqual(0);
      expect(n.velocity).toBeGreaterThanOrEqual(1);
      expect(n.velocity).toBeLessThanOrEqual(127);
    }
  });

  it('is a no-op with zero amounts', () => {
    expect(humanize(notes, { timing: 0, velocity: 0 }, createRandom(1))).toEqual(notes);
  });
});

describe('helpers', () => {
  it('clampVelocity rounds and clamps', () => {
    expect([clampVelocity(0), clampVelocity(64.6), clampVelocity(200)]).toEqual([1, 65, 127]);
  });

  it('sortNotes orders by time, then pitch', () => {
    const sorted = sortNotes([
      note(1, { pitch: 38 }),
      note(0, { pitch: 42 }),
      note(0, { pitch: 36 }),
    ]);
    expect(sorted.map((n) => [n.startTime, n.pitch])).toEqual([
      [0, 36],
      [0, 42],
      [1, 38],
    ]);
  });
});

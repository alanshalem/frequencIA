import { describe, expect, it } from 'vitest';

import type { Note } from '../model.js';
import { generateDrumPattern } from './drum-patterns.js';
import { DRUM_VOICES } from './drums.js';
import { applyGroove, GROOVES } from './groove.js';
import { createRandom } from './random.js';

const note = (pitch: number, startTime: number, velocity = 100): Note => ({
  pitch,
  startTime,
  duration: 0.25,
  velocity,
  mute: false,
});

describe('applyGroove', () => {
  it('straight leaves the notes alone', () => {
    const notes = [note(36, 0), note(42, 0.25), note(42, 0.5)];
    expect(applyGroove(notes, GROOVES.straight, { tempo: 120, drums: true })).toEqual(notes);
  });

  it('MPC swing moves the second sixteenth of each eighth to swing% of the eighth', () => {
    const [onBeat, swung] = applyGroove([note(60, 0), note(60, 0.25)], GROOVES.mpc_56, {
      tempo: 120,
    });
    expect(onBeat?.startTime).toBe(0);
    // 56% de una corchea (0.5 beats) = 0.28.
    expect(swung?.startTime).toBeCloseTo(0.28);
  });

  it('pushes each drum voice by its own milliseconds and keeps the kick on the grid', () => {
    const [kick, hat] = applyGroove([note(36, 1), note(42, 1)], GROOVES.techno_push, {
      tempo: 120,
      drums: true,
    });
    expect(kick?.startTime).toBe(1);
    // 6 ms a 120 BPM = 0.012 beats.
    expect(hat?.startTime).toBeCloseTo(1.012);
  });

  it('accents by position in the beat and scales with amount', () => {
    const notes = [0, 0.25, 0.5, 0.75].map((start) => note(42, start, 100));
    const full = applyGroove(notes, GROOVES.techno_push, { tempo: 120, drums: true });
    expect(full.map((n) => n.velocity)).toEqual([100, 84, 95, 80]);
    const half = applyGroove(notes, GROOVES.techno_push, {
      tempo: 120,
      drums: true,
      amount: 0.5,
    });
    expect(half.map((n) => n.velocity)).toEqual([100, 92, 98, 90]);
  });

  it('adds a reproducible residual and never moves notes before zero', () => {
    const notes = [note(60, 0), note(62, 1)];
    const options = {
      tempo: 120,
      residual: { random: createRandom(5), timingMs: 4, velocity: 5 },
    };
    const first = applyGroove(notes, GROOVES.straight, options);
    const again = applyGroove(notes, GROOVES.straight, {
      ...options,
      residual: { ...options.residual, random: createRandom(5) },
    });
    expect(first).toEqual(again);
    expect(first.every((n) => n.startTime >= 0)).toBe(true);
    expect(first.some((n, i) => n.velocity !== notes[i]?.velocity)).toBe(true);
  });
});

describe('drum variation', () => {
  const base = { style: 'techno', bars: 8, humanize: 0, seed: 11, groove: 'straight' } as const;
  const bars = (notes: Note[], pitch: number): string[] =>
    Array.from({ length: 8 }, (_, bar) =>
      notes
        .filter((n) => n.pitch === pitch && n.startTime >= bar * 4 && n.startTime < bar * 4 + 4)
        .map((n) => `${String(n.startTime - bar * 4)}:${String(n.velocity)}`)
        .join(' '),
    );

  it('with variation 0 every bar is the same loop', () => {
    const notes = generateDrumPattern({ ...base, variation: 0, fills: false });
    expect(new Set(bars(notes, DRUM_VOICES.closedHat)).size).toBe(1);
    expect(new Set(bars(notes, DRUM_VOICES.kick)).size).toBe(1);
  });

  it('varies bars but keeps the four on the floor kick and the main clap', () => {
    const notes = generateDrumPattern({ ...base, variation: 1, fills: false });
    expect(new Set(bars(notes, DRUM_VOICES.closedHat)).size).toBeGreaterThan(1);
    for (let bar = 0; bar < 8; bar += 1) {
      const kicks = notes
        .filter((n) => n.pitch === DRUM_VOICES.kick && n.velocity >= 100)
        .map((n) => n.startTime)
        .filter((start) => start >= bar * 4 && start < bar * 4 + 4);
      expect(kicks).toEqual([0, 1, 2, 3].map((beat) => bar * 4 + beat));
    }
    // Open hat cerrando cada frase de 4 compases.
    const openHats = notes.filter((n) => n.pitch === DRUM_VOICES.openHat).map((n) => n.startTime);
    expect(openHats).toEqual(expect.arrayContaining([15.5, 31.5]));
  });

  it('closes phrases of long clips with a short clap fill', () => {
    const notes = generateDrumPattern({ ...base, variation: 0, fills: true });
    const claps = notes.filter((n) => n.pitch === DRUM_VOICES.clap && n.velocity >= 72);
    expect(claps.map((n) => n.startTime)).toEqual(expect.arrayContaining([15.5, 15.75]));
    // El último compás lleva el redoble de snare, no el de clap.
    expect(notes.filter((n) => n.pitch === DRUM_VOICES.snare).map((n) => n.startTime)).toEqual([
      31, 31.25, 31.5, 31.75,
    ]);
  });

  it('is reproducible by seed', () => {
    const options = { ...base, variation: 0.7 };
    expect(generateDrumPattern(options)).toEqual(generateDrumPattern(options));
  });
});

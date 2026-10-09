import { describe, expect, it } from 'vitest';

import type { Note } from '../model.js';
import { DRUM_STYLE_NAMES, DRUM_STYLES, generateDrumPattern } from './drum-patterns.js';
import { DRUM_VOICES } from './drums.js';

const STRAIGHT = {
  swing: 0,
  humanize: 0,
  fills: false,
  seed: 1,
  groove: 'straight',
  variation: 0,
} as const;

function startsOf(notes: Note[], pitch: number): number[] {
  return notes.filter((n) => n.pitch === pitch).map((n) => n.startTime);
}

describe('DRUM_STYLES', () => {
  it.each(DRUM_STYLE_NAMES)('%s has valid 16-step rows and sane defaults', (name) => {
    const style = DRUM_STYLES[name];
    for (const row of Object.values(style.grid)) expect(row).toMatch(/^[Xxor.]{16}$/);
    expect(style.bpm[0]).toBeLessThan(style.bpm[1]);
    expect(style.swing).toBeGreaterThanOrEqual(0);
    expect(style.humanize).toBeLessThanOrEqual(1);
  });
});

describe('generateDrumPattern', () => {
  it('house: four on the floor, claps on 2 and 4, open hats on the offbeats', () => {
    const notes = generateDrumPattern({ style: 'house', bars: 1, ...STRAIGHT });
    expect(startsOf(notes, DRUM_VOICES.kick)).toEqual([0, 1, 2, 3]);
    expect(startsOf(notes, DRUM_VOICES.clap)).toEqual([1, 3]);
    expect(startsOf(notes, DRUM_VOICES.openHat)).toEqual([0.5, 1.5, 2.5, 3.5]);
  });

  it('trap: half-time snare on beat 3 and a 32nd hat roll', () => {
    const notes = generateDrumPattern({ style: 'trap', bars: 1, ...STRAIGHT });
    expect(startsOf(notes, DRUM_VOICES.snare)).toEqual([2]);
    const hats = startsOf(notes, DRUM_VOICES.closedHat);
    expect(hats).toContain(3.125);
    expect(hats).toContain(3.375);
  });

  it('dnb: two-step kick on 1 and the "and" of 3, snare on 2 and 4', () => {
    const notes = generateDrumPattern({ style: 'dnb', bars: 1, ...STRAIGHT });
    expect(startsOf(notes, DRUM_VOICES.kick)).toEqual([0, 2.5]);
    expect(startsOf(notes, DRUM_VOICES.snare).filter(Number.isInteger)).toEqual([1, 3]);
  });

  it('reggaeton: dembow snare pattern', () => {
    const notes = generateDrumPattern({ style: 'reggaeton', bars: 1, ...STRAIGHT });
    expect(startsOf(notes, DRUM_VOICES.snare)).toEqual([0.75, 1.5, 2.75, 3.5]);
  });

  it('maps accents, normals and ghosts to velocities', () => {
    const notes = generateDrumPattern({ style: 'lofi', bars: 1, ...STRAIGHT });
    const snare = notes.filter((n) => n.pitch === DRUM_VOICES.snare);
    expect(snare.map((n) => n.velocity)).toEqual([120, 60, 120, 60]);
  });

  it('repeats the pattern for every bar', () => {
    const notes = generateDrumPattern({ style: 'house', bars: 4, ...STRAIGHT });
    expect(startsOf(notes, DRUM_VOICES.kick)).toHaveLength(16);
    expect(Math.max(...notes.map((n) => n.startTime + n.duration))).toBeLessThanOrEqual(16);
  });

  it('adds a crescendo snare fill on the last bar only', () => {
    const notes = generateDrumPattern({ style: 'house', bars: 4, ...STRAIGHT, fills: true });
    const fill = notes.filter((n) => n.pitch === DRUM_VOICES.snare);
    expect(fill.map((n) => n.startTime)).toEqual([15, 15.25, 15.5, 15.75]);
    expect(fill.map((n) => n.velocity)).toEqual([70, 85, 100, 115]);
  });

  it('a fill on top of an existing snare keeps a single, louder note', () => {
    const notes = generateDrumPattern({ style: 'hiphop', bars: 2, ...STRAIGHT, fills: true });
    const atBeat7 = notes.filter((n) => n.pitch === DRUM_VOICES.snare && n.startTime === 7);
    expect(atBeat7).toHaveLength(1);
    expect(atBeat7[0]?.velocity).toBe(120);
  });

  it('does not add fills to a single bar', () => {
    const plain = generateDrumPattern({ style: 'house', bars: 1, ...STRAIGHT });
    const withFills = generateDrumPattern({ style: 'house', bars: 1, ...STRAIGHT, fills: true });
    expect(withFills).toEqual(plain);
  });

  it('uses the first 12 steps of the grid in 3/4', () => {
    const notes = generateDrumPattern({ style: 'house', bars: 2, beatsPerBar: 3, ...STRAIGHT });
    expect(startsOf(notes, DRUM_VOICES.kick)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(Math.max(...notes.map((n) => n.startTime))).toBeLessThan(6);
  });

  it('is reproducible by seed and varies between seeds when humanized', () => {
    const options = { style: 'lofi', bars: 2, seed: 99 } as const;
    expect(generateDrumPattern(options)).toEqual(generateDrumPattern(options));
    expect(generateDrumPattern({ ...options, seed: 100 })).not.toEqual(
      generateDrumPattern(options),
    );
  });

  it('applies the style swing by default (lofi swings its offbeat sixteenths)', () => {
    const notes = generateDrumPattern({
      style: 'lofi',
      bars: 1,
      humanize: 0,
      fills: false,
      seed: 1,
      groove: 'straight',
      variation: 0,
    });
    const ghostSnare = notes.find((n) => n.pitch === DRUM_VOICES.snare && n.velocity === 60);
    expect(ghostSnare?.startTime).toBeCloseTo(1.75 + (0.5 * 0.25) / 3);
  });

  it('keeps every note valid', () => {
    for (const style of DRUM_STYLE_NAMES) {
      for (const n of generateDrumPattern({ style, bars: 4, humanize: 1, seed: 3 })) {
        expect(n.pitch).toBeGreaterThanOrEqual(0);
        expect(n.velocity).toBeGreaterThanOrEqual(1);
        expect(n.velocity).toBeLessThanOrEqual(127);
        expect(n.startTime).toBeGreaterThanOrEqual(0);
        expect(n.duration).toBeGreaterThan(0);
      }
    }
  });

  it.each([0, 1.5, -1])('rejects bars = %d', (bars) => {
    expect(() => generateDrumPattern({ style: 'house', bars, seed: 1 })).toThrow(RangeError);
  });

  it('rejects bar lengths off the sixteenth grid', () => {
    expect(() =>
      generateDrumPattern({ style: 'house', bars: 1, beatsPerBar: 2.1, seed: 1 }),
    ).toThrow(RangeError);
  });
});

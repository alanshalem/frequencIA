import { describe, expect, it } from 'vitest';

import type { Note } from '../model.js';
import {
  BASS_PATTERN_NAMES,
  CHORD_RHYTHM_NAMES,
  chordName,
  chordSegments,
  chordsFromNotes,
  arrangeBassline,
  arrangeChords,
} from './arrangers.js';
import { parseChord } from './harmony.js';
import { midiToNoteName } from './notes.js';
import { createRandom } from './random.js';

const progression = (...symbols: string[]) =>
  symbols.map((symbol) => parseChord(symbol, 'A', 'minor'));
const AM_F_G_EM = progression('i', 'VI', 'VII', 'v');
const base = { beatsPerBar: 4, barsPerChord: 1, bars: 4 };

describe('chordSegments', () => {
  it('gives each chord barsPerChord bars and cycles to fill the clip', () => {
    const segments = chordSegments(AM_F_G_EM, 16, 4, 4);
    expect(segments.map((s) => [chordName(s.chord), s.start, s.length])).toEqual([
      ['Am', 0, 16],
      ['F', 16, 16],
      ['G', 32, 16],
      ['Em', 48, 16],
    ]);
    expect(chordSegments(progression('i', 'VI'), 3, 4, 1).map((s) => chordName(s.chord))).toEqual([
      'Am',
      'F',
      'Am',
    ]);
  });

  it('rejects an empty progression', () => {
    expect(() => chordSegments([], 4, 4, 1)).toThrow(RangeError);
  });
});

describe('arrangeChords', () => {
  it('sustain: one voiced chord per segment, lasting the whole segment', () => {
    const notes = arrangeChords(AM_F_G_EM, { ...base, rhythm: 'sustain', octave: 3 });
    expect(notes).toHaveLength(12);
    const first = notes.filter((note) => note.startTime === 0);
    expect(first.map((note) => midiToNoteName(note.pitch))).toEqual(['A3', 'C4', 'E4']);
    expect(first.every((note) => note.duration === 4)).toBe(true);
  });

  it('stabs: short syncopated hits with an accent on the first one of each chord', () => {
    const notes = arrangeChords(progression('i'), { ...base, bars: 1, rhythm: 'stabs', octave: 3 });
    const starts = [...new Set(notes.map((note) => note.startTime))];
    expect(starts).toEqual([0, 0.75, 1.5, 2.5, 3.25]);
    expect(notes.every((note) => note.duration < 0.25)).toBe(true);
    expect(notes.find((note) => note.startTime === 0)?.velocity).toBeGreaterThan(
      notes.find((note) => note.startTime === 0.75)?.velocity ?? 999,
    );
  });

  it('close and open voicings keep the root in the bass of every chord', () => {
    const bass = (voicing: 'close' | 'open'): string[] => {
      const notes = arrangeChords(AM_F_G_EM, { ...base, rhythm: 'sustain', octave: 3, voicing });
      return [0, 4, 8, 12].map((start) =>
        midiToNoteName(Math.min(...notes.filter((n) => n.startTime === start).map((n) => n.pitch))),
      );
    };
    expect(bass('close')).toEqual(['A3', 'F3', 'G3', 'E3']);
    expect(bass('open')).toEqual(['A3', 'F3', 'G3', 'E3']);
    const open = arrangeChords(AM_F_G_EM, {
      ...base,
      bars: 1,
      rhythm: 'sustain',
      octave: 3,
      voicing: 'open',
    });
    expect(open.map((note) => midiToNoteName(note.pitch))).toEqual(['A3', 'E4', 'C5']);
  });

  it.each(CHORD_RHYTHM_NAMES)('%s keeps every note inside the clip', (rhythm) => {
    for (const note of arrangeChords(AM_F_G_EM, { ...base, bars: 8, rhythm, octave: 3 })) {
      expect(note.startTime + note.duration).toBeLessThanOrEqual(32);
      expect(note.pitch).toBeGreaterThanOrEqual(45);
    }
  });
});

describe('arrangeBassline', () => {
  it('root: one sustained root per chord in the bass register (A1 = 45)', () => {
    const notes = arrangeBassline(AM_F_G_EM, { ...base, pattern: 'root', octave: 1 });
    expect(
      notes.map((note) => [midiToNoteName(note.pitch), note.startTime, note.duration]),
    ).toEqual([
      ['A1', 0, 4],
      ['F1', 4, 4],
      ['G1', 8, 4],
      ['E1', 12, 4],
    ]);
  });

  it('octaves alternate root and octave in eighths', () => {
    const notes = arrangeBassline(progression('i'), {
      ...base,
      bars: 1,
      pattern: 'octaves',
      octave: 1,
    });
    expect(notes.map((note) => midiToNoteName(note.pitch))).toEqual([
      'A1',
      'A2',
      'A1',
      'A2',
      'A1',
      'A2',
      'A1',
      'A2',
    ]);
  });

  it('walking: root, third, fifth and a half-step approach to the next chord', () => {
    const notes = arrangeBassline(progression('i', 'VI'), {
      ...base,
      bars: 2,
      pattern: 'walking',
      octave: 1,
    });
    expect(notes.slice(0, 4).map((note) => midiToNoteName(note.pitch))).toEqual([
      'A1',
      'C2',
      'E2',
      'E1',
    ]);
    expect(notes[4] !== undefined && midiToNoteName(notes[4].pitch)).toBe('F1');
  });

  it.each(BASS_PATTERN_NAMES)('%s stays in the bass register and inside the clip', (pattern) => {
    for (const note of arrangeBassline(AM_F_G_EM, { ...base, bars: 8, pattern, octave: 1 })) {
      expect(note.pitch).toBeLessThan(60);
      expect(note.startTime + note.duration).toBeLessThanOrEqual(32);
    }
  });
});

describe('chordsFromNotes', () => {
  it('derives one chord per bar from a chord clip (root = lowest note)', () => {
    const keys = arrangeChords(AM_F_G_EM, { ...base, rhythm: 'sustain', octave: 3 });
    expect(chordsFromNotes(keys, 4, 4).map(chordName)).toEqual(['Am', 'F', 'G', 'Em']);
  });

  it('repeats the previous chord on empty bars and fails if the first bar is empty', () => {
    const one: Note[] = [{ pitch: 57, startTime: 0, duration: 1, velocity: 100, mute: false }];
    expect(chordsFromNotes(one, 3, 4).map(chordName)).toEqual(['A', 'A', 'A']);
    expect(() => chordsFromNotes([], 1, 4)).toThrow(/bar 1 has no notes/);
  });

  it('detects diminished chords', () => {
    const bdim = [71, 74, 77].map((pitch) => ({
      pitch,
      startTime: 0,
      duration: 4,
      velocity: 90,
      mute: false,
    }));
    expect(chordsFromNotes(bdim, 1, 4).map(chordName)).toEqual(['Bdim']);
  });
});

describe('expressive chords and basslines', () => {
  const chord = progression('i');

  it('strums the voices from low to high, ending together, with a singing top voice', () => {
    const notes = arrangeChords(chord, {
      ...base,
      bars: 1,
      rhythm: 'sustain',
      octave: 3,
      voicing: 'close',
      strum: 0.05,
      dynamics: true,
      legato: 0.9,
    });
    expect(notes.map((n) => n.startTime)).toEqual([0, 0.05, 0.1]);
    notes.forEach((n) => {
      expect(n.startTime + n.duration).toBeCloseTo(3.6);
    });
    const [low, inner, top] = notes.map((n) => n.velocity);
    expect(top).toBeGreaterThan(low ?? 0);
    expect(low).toBeGreaterThan(inner ?? 0);
  });

  it('gates each bass note to a fraction of the gap to the next one', () => {
    const notes = arrangeBassline(chord, {
      ...base,
      bars: 1,
      pattern: 'offbeat',
      octave: 1,
      gate: 0.5,
    });
    expect(notes.map((n) => n.startTime)).toEqual([0.5, 1.5, 2.5, 3.5]);
    // Un beat entre notas → medio beat; la última llega hasta el final del compás.
    expect(notes.map((n) => n.duration)).toEqual([0.5, 0.5, 0.5, 0.25]);
  });

  it('accents the downbeat and the offbeats over the in-between sixteenths', () => {
    const notes = arrangeBassline(chord, {
      ...base,
      bars: 1,
      pattern: 'rolling',
      octave: 1,
      accents: true,
    });
    expect(notes.slice(0, 3).map((n) => n.velocity)).toEqual([90, 104, 90]);
  });

  it('bounce jumps octaves off the kick', () => {
    const notes = arrangeBassline(chord, { ...base, bars: 1, pattern: 'bounce', octave: 1 });
    expect(notes.map((n) => n.startTime)).toEqual([0.5, 0.75, 1.5, 2.5, 2.75, 3.5, 3.75]);
    expect(notes[1]?.pitch).toBe((notes[0]?.pitch ?? 0) + 12);
  });

  it('varies phrase endings and adds ghost notes, reproducibly', () => {
    const options = { ...base, bars: 4, pattern: 'offbeat' as const, octave: 1, variation: 1 };
    const plain = arrangeBassline(chord, options);
    const varied = arrangeBassline(chord, { ...options, random: createRandom(3) });
    expect(varied).toEqual(arrangeBassline(chord, { ...options, random: createRandom(3) }));
    expect(varied.length).toBeGreaterThan(plain.length);
    const lastOfPhrase = varied.filter((n) => n.startTime < 16 && n.velocity !== 56).at(-1);
    expect(lastOfPhrase?.pitch).toBeGreaterThan(plain.at(-1)?.pitch ?? 0);
  });
});

import { describe, expect, it } from 'vitest';

import { midiToNoteName } from './notes.js';
import {
  closeVoicing,
  openVoicing,
  parseChord,
  pitchClass,
  SCALES,
  voiceLeadingVoicing,
  type ScaleName,
} from './harmony.js';

const names = (pitches: number[]): string[] => pitches.map(midiToNoteName);

describe('pitchClass', () => {
  it.each([
    ['C', 0],
    ['A', 9],
    ['F#', 6],
    ['Bb', 10],
    ['cb', 11],
    ['B#', 0],
  ])('%s → %i', (key, value) => {
    expect(pitchClass(key)).toBe(value);
  });

  it('rejects anything else', () => {
    expect(() => pitchClass('H')).toThrow(/Invalid key/);
    expect(() => pitchClass('Am')).toThrow(/Invalid key/);
  });
});

describe('SCALES', () => {
  it.each(Object.entries(SCALES))('%s has 7 ascending degrees from the tonic', (_, degrees) => {
    expect(degrees).toHaveLength(7);
    expect(degrees[0]).toBe(0);
    for (let i = 1; i < degrees.length; i += 1)
      expect(degrees[i]).toBeGreaterThan(degrees[i - 1] ?? 0);
  });
});

describe('parseChord', () => {
  const inAMinor = (text: string) => parseChord(text, 'A', 'minor');

  it('reads the i-VI-III-VII progression in A minor', () => {
    expect(['i', 'VI', 'III', 'VII'].map((text) => names(closeVoicing(inAMinor(text), 3)))).toEqual(
      [
        ['A3', 'C4', 'E4'],
        ['F3', 'A3', 'C4'],
        ['C3', 'E3', 'G3'],
        ['G3', 'B3', 'D4'],
      ],
    );
  });

  it('takes the quality from case and suffix, not from the scale', () => {
    expect(inAMinor('V').quality).toBe('major');
    expect(names(closeVoicing(inAMinor('V'), 3))).toEqual(['E3', 'G#3', 'B3']);
    expect(inAMinor('v').quality).toBe('minor');
    expect(inAMinor('ii°').quality).toBe('dim');
    expect(inAMinor('iiø').quality).toBe('m7b5');
    expect(inAMinor('V7').quality).toBe('dom7');
    expect(inAMinor('i7').quality).toBe('min7');
    expect(parseChord('Imaj7', 'C', 'major').quality).toBe('maj7');
    expect(parseChord('IVsus2', 'C', 'major').quality).toBe('sus2');
  });

  it('applies accidentals to the degree (borrowed chords)', () => {
    const flatSeven = parseChord('bVII', 'C', 'major');
    expect(names(closeVoicing(flatSeven, 3))).toEqual(['A#3', 'D4', 'F4']);
  });

  it.each([
    ['Am', ['A3', 'C4', 'E4']],
    ['F', ['F3', 'A3', 'C4']],
    ['G7', ['G3', 'B3', 'D4', 'F4']],
    ['Cmaj7', ['C3', 'E3', 'G3', 'B3']],
    ['F#m7', ['F#3', 'A3', 'C#4', 'E4']],
    ['Bdim', ['B3', 'D4', 'F4']],
    ['Dsus4', ['D3', 'G3', 'A3']],
  ])('reads chord symbol %s', (symbol, expected) => {
    expect(names(closeVoicing(parseChord(symbol, 'C', 'major'), 3))).toEqual(expected);
  });

  it.each(['X', 'Hm', 'iiii', '', 'Am9add11'])('rejects %j', (text) => {
    expect(() => parseChord(text, 'C', 'major')).toThrow(/Invalid chord/);
  });

  it.each<ScaleName>(['dorian', 'phrygian', 'lydian', 'mixolydian', 'harmonic_minor'])(
    'roots follow the %s scale',
    (scale) => {
      const degrees = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'].map(
        (numeral) => parseChord(numeral, 'C', scale).root,
      );
      expect(degrees).toEqual([...SCALES[scale]]);
    },
  );
});

describe('voiceLeadingVoicing', () => {
  it('starts in close position', () => {
    expect(names(voiceLeadingVoicing(parseChord('Am', 'A', 'minor'), null, 3))).toEqual([
      'A3',
      'C4',
      'E4',
    ]);
  });

  it('moves little between chords instead of jumping to root position', () => {
    const am = voiceLeadingVoicing(parseChord('Am', 'A', 'minor'), null, 3);
    const f = voiceLeadingVoicing(parseChord('F', 'A', 'minor'), am, 3);
    const movement = (a: number[], b: number[]) => {
      const mean = (pitches: number[]) => pitches.reduce((sum, p) => sum + p, 0) / pitches.length;
      return Math.abs(mean(a) - mean(b));
    };
    expect(movement(am, f)).toBeLessThan(
      movement(am, closeVoicing(parseChord('F', 'A', 'minor'), 3)) + 0.01,
    );
    expect(new Set(f.map((pitch) => pitch % 12))).toEqual(new Set([5, 9, 0]));
  });

  it('keeps chords in a playable register', () => {
    let previous: number[] | null = null;
    for (const symbol of ['Am', 'F', 'C', 'G', 'Em', 'Dm', 'E7', 'Am']) {
      previous = voiceLeadingVoicing(parseChord(symbol, 'A', 'minor'), previous, 3);
      expect(Math.min(...previous)).toBeGreaterThanOrEqual(45);
      expect(Math.max(...previous)).toBeLessThanOrEqual(84);
    }
  });
});

describe('openVoicing', () => {
  it('spreads triads: root, fifth, then the third an octave up', () => {
    const c = parseChord('C', 'C', 'major');
    expect(openVoicing(c, 3).map(midiToNoteName)).toEqual(['C3', 'G3', 'E4']);
  });

  it('keeps sevenths above the third', () => {
    const am7 = parseChord('Am7', 'A', 'minor');
    expect(openVoicing(am7, 2).map(midiToNoteName)).toEqual(['A2', 'E3', 'C4', 'G4']);
  });
});

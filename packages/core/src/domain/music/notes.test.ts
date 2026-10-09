import { describe, expect, it } from 'vitest';

import { midiToNoteName, noteNameToMidi, parsePitch } from './notes.js';

describe('noteNameToMidi (convención de Ableton: C3 = 60)', () => {
  it.each([
    ['C-2', 0],
    ['C#-2', 1],
    ['C1', 36],
    ['D1', 38],
    ['F#1', 42],
    ['C3', 60],
    ['A3', 69],
    ['B3', 71],
    ['G8', 127],
  ])('%s → %i', (name, midi) => {
    expect(noteNameToMidi(name)).toBe(midi);
  });

  it.each([
    ['Db1', 37],
    ['Bb2', 58],
    ['E#3', 65],
    ['Cb3', 59],
    ['c3', 60],
    ['f♯1', 42],
    ['B♭-1', 22],
    [' C3 ', 60],
  ])('acepta bemoles, sostenidos unicode, minúsculas y espacios: %s → %i', (name, midi) => {
    expect(noteNameToMidi(name)).toBe(midi);
  });

  it.each(['H3', 'C', '3', 'C#', 'C3.5', '', 'Cbb3', 'C 3'])(
    'rechaza nombres inválidos: %j',
    (name) => {
      expect(() => noteNameToMidi(name)).toThrow(/invalid note name/i);
    },
  );

  it.each(['G#8', 'A8', 'B-3', 'Cb-2'])('rechaza notas fuera de 0..127: %s', (name) => {
    expect(() => noteNameToMidi(name)).toThrow(/out of range/i);
  });
});

describe('midiToNoteName', () => {
  it.each([
    [0, 'C-2'],
    [36, 'C1'],
    [42, 'F#1'],
    [60, 'C3'],
    [127, 'G8'],
  ])('%i → %s', (midi, name) => {
    expect(midiToNoteName(midi)).toBe(name);
  });

  it('es inversa de noteNameToMidi para los 128 pitches', () => {
    for (let midi = 0; midi <= 127; midi += 1) {
      expect(noteNameToMidi(midiToNoteName(midi))).toBe(midi);
    }
  });

  it.each([-1, 128, 60.5, Number.NaN])('rechaza %d', (midi) => {
    expect(() => midiToNoteName(midi)).toThrow(RangeError);
  });
});

describe('parsePitch', () => {
  it('acepta números MIDI y nombres', () => {
    expect(parsePitch(36)).toBe(36);
    expect(parsePitch('C1')).toBe(36);
  });

  it('rechaza números fuera de rango', () => {
    expect(() => parsePitch(128)).toThrow(RangeError);
  });
});

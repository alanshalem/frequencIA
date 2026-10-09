import type { Note } from '../model.js';
import { MAX_PITCH, MIN_PITCH } from './notes.js';
import { sortNotes } from './rhythm.js';

/**
 * Ritmo euclidiano E(pulses, steps) con el algoritmo de Bjorklund: reparte los golpes lo
 * más parejo posible (E(3,8) = tresillo x..x..x.). rotation corre el patrón a la izquierda.
 */
export function euclidean(pulses: number, steps: number, rotation = 0): boolean[] {
  if (!Number.isInteger(steps) || steps < 1) throw new RangeError('steps must be at least 1');
  if (!Number.isInteger(pulses) || pulses < 0 || pulses > steps) {
    throw new RangeError(`pulses must be between 0 and steps (${String(steps)})`);
  }
  if (pulses === 0) return Array.from({ length: steps }, () => false);
  let head: number[][] = Array.from({ length: pulses }, () => [1]);
  let tail: number[][] = Array.from({ length: steps - pulses }, () => [0]);
  while (tail.length > 1) {
    const pairs = Math.min(head.length, tail.length);
    const merged = head.slice(0, pairs).map((group, i) => [...group, ...(tail[i] ?? [])]);
    const rest = head.length > pairs ? head.slice(pairs) : tail.slice(pairs);
    head = merged;
    tail = rest;
  }
  const pattern = [...head, ...tail].flat().map((bit) => bit === 1);
  const shift = ((rotation % steps) + steps) % steps;
  return [...pattern.slice(shift), ...pattern.slice(0, shift)];
}

export function transposeNotes(notes: readonly Note[], semitones: number): Note[] {
  return notes.map((note) => {
    const pitch = note.pitch + semitones;
    if (pitch < MIN_PITCH || pitch > MAX_PITCH) {
      throw new RangeError(
        `transposing by ${String(semitones)} moves pitch ${String(note.pitch)} out of 0..127`,
      );
    }
    return { ...note, pitch };
  });
}

/** Grillas de cuantización en beats (negras). T = tresillo. */
export const QUANTIZE_GRIDS = {
  '1/4': 1,
  '1/8': 0.5,
  '1/8T': 1 / 3,
  '1/16': 0.25,
  '1/16T': 1 / 6,
  '1/32': 0.125,
} as const;
export type QuantizeGrid = keyof typeof QUANTIZE_GRIDS;
export const QUANTIZE_GRID_NAMES = Object.keys(QUANTIZE_GRIDS) as QuantizeGrid[];

/**
 * Acerca el inicio de cada nota a la grilla. strength 1 = a la grilla exacta, 0.5 = a mitad
 * de camino (conserva algo del feel). La duración no cambia.
 */
export function quantizeNotes(
  notes: readonly Note[],
  grid: QuantizeGrid,
  strength: number,
): Note[] {
  if (strength < 0 || strength > 1) throw new RangeError('strength must be between 0 and 1');
  const size = QUANTIZE_GRIDS[grid];
  return sortNotes(
    notes.map((note) => {
      const target = Math.round(note.startTime / size) * size;
      return { ...note, startTime: note.startTime + (target - note.startTime) * strength };
    }),
  );
}

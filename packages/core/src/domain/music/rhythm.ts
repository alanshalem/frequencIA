import type { Note } from '../model.js';
import { jitter, type Random } from './random.js';

const EPSILON = 1e-9;
export const SIXTEENTH = 0.25;

/**
 * Swing: atrasa las subdivisiones "de contratiempo" de la grilla (por defecto, las
 * semicorcheas impares). amount 0 = recto; 1 = feel de tresillo (2:1).
 */
export function applySwing(notes: readonly Note[], amount: number, grid = SIXTEENTH): Note[] {
  if (amount < 0 || amount > 1) throw new RangeError('swing must be between 0 and 1');
  const offset = (amount * grid) / 3;
  return notes.map((note) => {
    const position = note.startTime / grid;
    const isOffbeat =
      Math.abs(position - Math.round(position)) < EPSILON && Math.round(position) % 2 === 1;
    return isOffbeat ? { ...note, startTime: note.startTime + offset } : { ...note };
  });
}

export interface HumanizeOptions {
  /** Desvío máximo de tiempo, en beats. */
  timing: number;
  /** Desvío máximo de velocity. */
  velocity: number;
}

/** Desvíos aleatorios (reproducibles con la seed) de tiempo y velocity. */
export function humanize(notes: readonly Note[], options: HumanizeOptions, random: Random): Note[] {
  return notes.map((note) => ({
    ...note,
    startTime: Math.max(0, note.startTime + jitter(random, options.timing)),
    velocity: clampVelocity(note.velocity + jitter(random, options.velocity)),
  }));
}

export function clampVelocity(velocity: number): number {
  return Math.min(127, Math.max(1, Math.round(velocity)));
}

export function sortNotes(notes: Note[]): Note[] {
  return notes.sort((a, b) => a.startTime - b.startTime || a.pitch - b.pitch);
}

// Nombres de nota con la convención de Ableton: C3 = 60 (do central), C-2 = 0, G8 = 127.

const PITCH_CLASSES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
const NATURALS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const ACCIDENTALS: Record<string, number> = { '': 0, '#': 1, '♯': 1, b: -1, '♭': -1 };
const NOTE_NAME = /^([A-Ga-g])([#♯b♭]?)(-?\d+)$/;
// En Ableton la octava de MIDI 0 es -2.
const OCTAVE_OFFSET = 2;

export const MIN_PITCH = 0;
export const MAX_PITCH = 127;

function assertPitch(midi: number): void {
  if (!Number.isInteger(midi) || midi < MIN_PITCH || midi > MAX_PITCH) {
    throw new RangeError(`MIDI pitch must be an integer 0..127, got ${String(midi)}`);
  }
}

export function noteNameToMidi(name: string): number {
  const match = NOTE_NAME.exec(name.trim());
  if (match === null) {
    throw new Error(`Invalid note name "${name}": use e.g. C3, F#1 or Bb2 (C3 = 60)`);
  }
  const [, letter = '', accidental = '', octave = ''] = match;
  const midi =
    (Number(octave) + OCTAVE_OFFSET) * 12 +
    (NATURALS[letter.toUpperCase()] ?? 0) +
    (ACCIDENTALS[accidental] ?? 0);
  if (midi < MIN_PITCH || midi > MAX_PITCH) {
    throw new RangeError(`Note "${name}" is out of range (C-2..G8)`);
  }
  return midi;
}

export function midiToNoteName(midi: number): string {
  assertPitch(midi);
  return `${PITCH_CLASSES[midi % 12] ?? ''}${String(Math.floor(midi / 12) - OCTAVE_OFFSET)}`;
}

/** Pitch como número MIDI o nombre ("C1"). Útil en inputs de tools para modelos chicos. */
export function parsePitch(pitch: number | string): number {
  if (typeof pitch === 'string') return noteNameToMidi(pitch);
  assertPitch(pitch);
  return pitch;
}

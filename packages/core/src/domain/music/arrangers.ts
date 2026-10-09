import type { Note } from '../model.js';
import type { Chord } from './harmony.js';
import { closeVoicing, openVoicing, rootPitch, voiceLeadingVoicing } from './harmony.js';
import { SIXTEENTH, sortNotes } from './rhythm.js';

/*
 * Acordes y bajos a partir de una progresión. Las grillas son de 16 semicorcheas por compás
 * de 4/4 (en otros compases se repiten, como en las baterías).
 *   x = golpe     . = silencio
 *   R = fundamental   O = octava   5 = quinta   3 = tercera   A = nota de aproximación
 */
const STEPS = 16;

export const CHORD_RHYTHMS = {
  sustain: null,
  stabs: 'x..x..x...x..x..',
  offbeat: '..x...x...x...x.',
  pulse: 'x.x.x.x.x.x.x.x.',
} as const;
export type ChordRhythm = keyof typeof CHORD_RHYTHMS;
export const CHORD_RHYTHM_NAMES = Object.keys(CHORD_RHYTHMS) as ChordRhythm[];

export const BASS_PATTERNS = {
  root: null,
  octaves: 'R.O.R.O.R.O.R.O.',
  eighths: 'R.R.R.R.R.R.R.R.',
  offbeat: '..R...R...R...R.',
  syncopated: 'R..R..R.R..R..O.',
  walking: 'R...3...5...A...',
} as const;
export type BassPattern = keyof typeof BASS_PATTERNS;
export const BASS_PATTERN_NAMES = Object.keys(BASS_PATTERNS) as BassPattern[];

interface Segment {
  chord: Chord;
  start: number;
  length: number;
}

/** Reparte la progresión: cada acorde dura barsPerChord compases y se repite hasta llenar. */
export function chordSegments(
  chords: readonly Chord[],
  bars: number,
  beatsPerBar: number,
  barsPerChord: number,
): Segment[] {
  if (chords.length === 0) throw new RangeError('the progression needs at least one chord');
  const segments: Segment[] = [];
  const length = barsPerChord * beatsPerBar;
  const total = bars * beatsPerBar;
  for (let start = 0, i = 0; start < total; start += length, i += 1) {
    const chord = chords[i % chords.length];
    if (chord !== undefined)
      segments.push({ chord, start, length: Math.min(length, total - start) });
  }
  return segments;
}

/** smooth = conducción de voces (default); close = fundamental en el bajo; open = abierto. */
export const CHORD_VOICINGS = ['smooth', 'close', 'open'] as const;
export type ChordVoicing = (typeof CHORD_VOICINGS)[number];

export interface ChordOptions {
  bars: number;
  beatsPerBar: number;
  barsPerChord: number;
  rhythm: ChordRhythm;
  /** Octava de los voicings (3 = alrededor de C3). */
  octave: number;
  voicing?: ChordVoicing;
}

export function arrangeChords(chords: readonly Chord[], options: ChordOptions): Note[] {
  const notes: Note[] = [];
  let previous: number[] | null = null;
  for (const segment of chordSegments(
    chords,
    options.bars,
    options.beatsPerBar,
    options.barsPerChord,
  )) {
    const voicing: number[] =
      options.voicing === 'close'
        ? closeVoicing(segment.chord, options.octave)
        : options.voicing === 'open'
          ? openVoicing(segment.chord, options.octave)
          : voiceLeadingVoicing(segment.chord, previous, options.octave);
    previous = voicing;
    const grid = CHORD_RHYTHMS[options.rhythm];
    const hits =
      grid === null
        ? [{ start: segment.start, duration: segment.length, velocity: 95 }]
        : gridHits(grid, segment, options.beatsPerBar).map((start, i) => ({
            start,
            duration: SIXTEENTH * 0.9,
            velocity: i === 0 ? 108 : 92,
          }));
    for (const hit of hits) {
      for (const pitch of voicing) {
        notes.push({
          pitch,
          startTime: hit.start,
          duration: hit.duration,
          velocity: hit.velocity,
          mute: false,
        });
      }
    }
  }
  return sortNotes(notes);
}

export interface BassOptions {
  bars: number;
  beatsPerBar: number;
  barsPerChord: number;
  pattern: BassPattern;
  /** Octava de la fundamental (1 = alrededor de C1, el registro típico de bajo). */
  octave: number;
}

export function arrangeBassline(chords: readonly Chord[], options: BassOptions): Note[] {
  const segments = chordSegments(chords, options.bars, options.beatsPerBar, options.barsPerChord);
  const notes: Note[] = [];
  segments.forEach((segment, index) => {
    const root = rootPitch(segment.chord, options.octave);
    const grid = BASS_PATTERNS[options.pattern];
    if (grid === null) {
      notes.push({
        pitch: root,
        startTime: segment.start,
        duration: segment.length,
        velocity: 100,
        mute: false,
      });
      return;
    }
    const nextRoot = rootPitch((segments[index + 1] ?? segment).chord, options.octave);
    for (const start of gridHits(grid, segment, options.beatsPerBar)) {
      const symbol = grid[Math.round((start - segment.start) / SIXTEENTH) % STEPS] ?? 'R';
      const step = options.pattern === 'walking' ? options.beatsPerBar / 4 : SIXTEENTH;
      notes.push({
        pitch: bassPitch(symbol, segment.chord, root, nextRoot),
        startTime: start,
        duration: options.pattern === 'walking' ? step * 0.95 : SIXTEENTH * 0.8,
        velocity: symbol === 'R' && start === segment.start ? 110 : 96,
        mute: false,
      });
    }
  });
  return sortNotes(notes);
}

/** Inicio (en beats) de cada golpe de la grilla dentro del segmento. */
function gridHits(grid: string, segment: Segment, beatsPerBar: number): number[] {
  const stepsPerBar = Math.round(beatsPerBar / SIXTEENTH);
  const segmentSteps = Math.round(segment.length / SIXTEENTH);
  const hits: number[] = [];
  for (let step = 0; step < segmentSteps; step += 1) {
    const symbol = grid[(step % stepsPerBar) % STEPS] ?? '.';
    if (symbol !== '.') hits.push(segment.start + step * SIXTEENTH);
  }
  return hits;
}

function bassPitch(symbol: string, chord: Chord, root: number, nextRoot: number): number {
  switch (symbol) {
    case 'O':
      return root + 12;
    case '5':
      return root + (chord.intervals[2] ?? 7);
    case '3':
      return root + (chord.intervals[1] ?? 4);
    case 'A':
      // Aproximación cromática: medio tono debajo de la próxima fundamental.
      return nextRoot - 1;
    default:
      return root;
  }
}

const TRIADS: { quality: Chord['quality']; intervals: [number, number, number] }[] = [
  { quality: 'major', intervals: [0, 4, 7] },
  { quality: 'minor', intervals: [0, 3, 7] },
  { quality: 'dim', intervals: [0, 3, 6] },
  { quality: 'aug', intervals: [0, 4, 8] },
];

/**
 * Reconoce el acorde por plantilla, así funciona con inversiones (A-C-F es F mayor): prueba
 * cada nota como fundamental, empezando por la más grave. Sin tríada clara, la fundamental
 * es la nota más grave.
 */
function recognizeChord(pitches: readonly number[]): Chord {
  const sorted = [...pitches].sort((a, b) => a - b);
  const classes = new Set(sorted.map((pitch) => pitch % 12));
  for (const candidate of new Set(sorted.map((pitch) => pitch % 12))) {
    for (const triad of TRIADS) {
      if (triad.intervals.every((interval) => classes.has((candidate + interval) % 12))) {
        return { root: candidate, quality: triad.quality, intervals: triad.intervals, symbol: '' };
      }
    }
  }
  const root = (sorted[0] ?? 0) % 12;
  const minor = classes.has((root + 3) % 12) && !classes.has((root + 4) % 12);
  return minor
    ? { root, quality: 'minor', intervals: [0, 3, 7], symbol: '' }
    : { root, quality: 'major', intervals: [0, 4, 7], symbol: '' };
}

/**
 * Acordes de un clip existente, uno por compás (reconocidos por plantilla, con inversiones).
 * Compases vacíos repiten el acorde anterior. Sirve para que el bajo siga a los teclados.
 */
export function chordsFromNotes(
  notes: readonly Note[],
  bars: number,
  beatsPerBar: number,
): Chord[] {
  const chords: Chord[] = [];
  let previous: Chord | null = null;
  for (let bar = 0; bar < bars; bar += 1) {
    const start = bar * beatsPerBar;
    const end = start + beatsPerBar;
    const sounding = notes.filter(
      (note) => note.startTime < end && note.startTime + note.duration > start,
    );
    if (sounding.length > 0) previous = recognizeChord(sounding.map((note) => note.pitch));
    if (previous === null) throw new RangeError(`bar ${String(bar + 1)} has no notes to follow`);
    chords.push(previous);
  }
  return chords;
}

const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
const SUFFIX: Record<Chord['quality'], string> = {
  major: '',
  minor: 'm',
  dim: 'dim',
  aug: 'aug',
  sus2: 'sus2',
  sus4: 'sus4',
  dom7: '7',
  maj7: 'maj7',
  min7: 'm7',
  m7b5: 'm7b5',
  dim7: 'dim7',
};

/** "Am", "F", "G7": para contarle al usuario qué acordes quedaron. */
export function chordName(chord: Chord): string {
  return `${SHARP_NAMES[chord.root] ?? '?'}${SUFFIX[chord.quality]}`;
}

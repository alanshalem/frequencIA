import type { Note } from '../model.js';
import type { Chord } from './harmony.js';
import { closeVoicing, openVoicing, rootPitch, voiceLeadingVoicing } from './harmony.js';
import type { Random } from './random.js';
import { clampVelocity, SIXTEENTH, sortNotes } from './rhythm.js';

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
  // Techno: semicorcheas que esquivan el kick.
  rolling: '.RRR.RRR.RRR.RRR',
  // High-tech minimal: contratiempos con saltos de octava que rebotan.
  bounce: '..RO..R...RO..RO',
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
  /** Rasgueo: cada voz entra este tanto (en beats) después de la anterior, de grave a aguda. */
  strum?: number;
  /** Dinámica por voz: la de arriba canta, las del medio acompañan. */
  dynamics?: boolean;
  /** Fracción del segmento que suena un acorde sostenido (aire antes del siguiente). Default 1. */
  legato?: number;
}

// Dinámica por voz (relativa a la velocity del golpe).
const TOP_VOICE = 6;
const BOTTOM_VOICE = 2;
const INNER_VOICE = -6;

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
        ? [{ start: segment.start, duration: segment.length * (options.legato ?? 1), velocity: 95 }]
        : gridHits(grid, segment, options.beatsPerBar).map((start, i) => ({
            start,
            duration: SIXTEENTH * 0.9,
            velocity: i === 0 ? 108 : 92,
          }));
    const voices = [...voicing].sort((a, b) => a - b);
    const strum = options.strum ?? 0;
    for (const hit of hits) {
      voices.forEach((pitch, i) => {
        const offset = i * strum;
        let velocity = hit.velocity;
        if (options.dynamics === true && voices.length > 1) {
          velocity += i === voices.length - 1 ? TOP_VOICE : i === 0 ? BOTTOM_VOICE : INNER_VOICE;
        }
        notes.push({
          pitch,
          startTime: hit.start + offset,
          // Las voces rasgueadas terminan juntas.
          duration: Math.max(SIXTEENTH / 4, hit.duration - offset),
          velocity: clampVelocity(velocity),
          mute: false,
        });
      });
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
  /**
   * Fracción del espacio hasta la nota siguiente que suena cada nota (0.2 = staccato,
   * 1 = legato). Sin esto, cada nota dura lo mismo.
   */
  gate?: number;
  /** Primera del compás fuerte, contratiempos firmes, el resto más suave. */
  accents?: boolean;
  /** 0..1: ghost notes y saltos al cierre de cada frase de 4 compases. Necesita `random`. */
  variation?: number;
  random?: Random;
}

const GHOST_VELOCITY = 56;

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
  sortNotes(notes);
  if (BASS_PATTERNS[options.pattern] === null) return notes;
  const length = options.bars * options.beatsPerBar;
  if (options.random !== undefined && (options.variation ?? 0) > 0) {
    varyBassline(notes, options, options.random, options.variation ?? 0);
  }
  if (options.accents === true) accentBassline(notes, options.beatsPerBar);
  if (options.gate !== undefined) gateBassline(notes, options.gate, length);
  return notes;
}

function stepInBar(start: number, beatsPerBar: number): number {
  return Math.round((start % beatsPerBar) / SIXTEENTH);
}

function accentBassline(notes: Note[], beatsPerBar: number): void {
  for (const note of notes) {
    if (note.velocity === GHOST_VELOCITY) continue;
    const step = stepInBar(note.startTime, beatsPerBar);
    note.velocity = step === 0 ? 112 : step % 4 === 2 ? 104 : step % 4 === 0 ? 100 : 90;
  }
}

/** Cada nota dura `gate` del espacio hasta la siguiente (la última, hasta el final del clip). */
function gateBassline(notes: Note[], gate: number, length: number): void {
  notes.forEach((note, i) => {
    const next = notes[i + 1]?.startTime ?? length;
    note.duration = Math.max(SIXTEENTH / 4, (next - note.startTime) * gate);
  });
}

/**
 * Variaciones de frase: al cierre de cada frase de 4 compases la última nota salta (octava o
 * quinta), y aparecen ghost notes cortas en semicorcheas libres.
 */
function varyBassline(notes: Note[], options: BassOptions, random: Random, amount: number): void {
  const { beatsPerBar, bars } = options;
  for (let bar = 0; bar < bars; bar += 1) {
    const start = bar * beatsPerBar;
    const inBar = notes.filter((n) => n.startTime >= start && n.startTime < start + beatsPerBar);
    const last = inBar.at(-1);
    if ((bar % 4 === 3 || bar === bars - 1) && last !== undefined && random() < amount) {
      last.pitch += random() < 0.5 ? 12 : 7;
    }
    const steps = Math.round(beatsPerBar / SIXTEENTH);
    for (let step = 1; step < steps; step += 1) {
      const time = start + step * SIXTEENTH;
      const taken = notes.some((n) => Math.abs(n.startTime - time) < 1e-9);
      const previous = [...inBar].reverse().find((n) => n.startTime < time);
      if (!taken && step % 4 !== 0 && previous !== undefined && random() < 0.1 * amount) {
        notes.push({
          pitch: previous.pitch,
          startTime: time,
          duration: SIXTEENTH * 0.5,
          velocity: GHOST_VELOCITY,
          mute: false,
        });
      }
    }
  }
  sortNotes(notes);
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

import type { Note } from '../model.js';
import { arrangeBassline, arrangeChords, type BassPattern, type ChordRhythm } from './arrangers.js';
import { generateDrumPattern, type DrumStyleName } from './drum-patterns.js';
import { DRUM_VOICES, type DrumVoice } from './drums.js';
import { rootPitch, type Chord } from './harmony.js';
import { createRandom, type Random } from './random.js';
import { clampVelocity, SIXTEENTH, sortNotes } from './rhythm.js';

/*
 * Un tema entero a partir de una estructura: cada sección toca sus partes (batería, bajo,
 * acordes, riser) y las transiciones salen solas: fill al cierre de cada sección, redoble y
 * riser en el build, corte de un beat antes del drop y crash al entrar. Todo reproducible
 * por seed; cada sección usa su propia seed, así las secciones repetidas son variaciones.
 */

export const SECTION_KINDS = ['intro', 'verse', 'build', 'drop', 'break', 'outro'] as const;
export type SectionKind = (typeof SECTION_KINDS)[number];

export const SONG_PARTS = ['drums', 'bass', 'chords', 'riser'] as const;
export type SongPart = (typeof SONG_PARTS)[number];

export const MAX_SONG_BARS = 512;
export const MAX_SECTION_BARS = 64;

const HATS: readonly DrumVoice[] = ['closedHat', 'pedalHat', 'shaker', 'tambourine'];

interface SectionRecipe {
  /** Voces de batería que suenan; null = todas las del estilo, [] = sin batería. */
  drums: readonly DrumVoice[] | null;
  bass: boolean;
  /** 'drop' = el ritmo de acordes del drop (dropChordRhythm). */
  chords: ChordRhythm | 'drop';
  /** Escala de la velocity de los acordes (dinámica de la sección). */
  chordLevel: number;
  build: boolean;
  crash: boolean;
}

const SECTIONS: Record<SectionKind, SectionRecipe> = {
  intro: {
    drums: ['kick', ...HATS],
    bass: false,
    chords: 'sustain',
    chordLevel: 0.8,
    build: false,
    crash: false,
  },
  verse: {
    drums: null,
    bass: true,
    chords: 'sustain',
    chordLevel: 0.9,
    build: false,
    crash: false,
  },
  build: {
    drums: HATS,
    bass: false,
    chords: 'sustain',
    chordLevel: 0.9,
    build: true,
    crash: false,
  },
  drop: { drums: null, bass: true, chords: 'drop', chordLevel: 1, build: false, crash: true },
  break: {
    drums: [],
    bass: false,
    chords: 'sustain',
    chordLevel: 0.75,
    build: false,
    crash: false,
  },
  outro: {
    drums: ['kick', ...HATS, 'openHat'],
    bass: true,
    chords: 'sustain',
    chordLevel: 0.8,
    build: false,
    crash: false,
  },
};

export interface SongSection {
  kind: SectionKind;
  bars: number;
}

export interface SongOptions {
  style: DrumStyleName;
  chords: readonly Chord[];
  barsPerChord: number;
  sections: readonly SongSection[];
  /** Beats (negras) por compás. Default 4. */
  beatsPerBar?: number;
  /** BPM (el groove de la batería está en milisegundos). Default 120. */
  tempo?: number;
  /** Default offbeat. */
  bassPattern?: BassPattern;
  /** Ritmo de los acordes en los drops. Default stabs. */
  dropChordRhythm?: ChordRhythm;
  seed: number;
}

export interface PlannedSection {
  kind: SectionKind;
  /** "Intro", "Drop 2"...: el número aparece si el tipo se repite. */
  name: string;
  /** En beats desde el inicio del tema. */
  start: number;
  length: number;
}

export interface SongClip {
  part: SongPart;
  /** Índice en sections. */
  section: number;
  /** En beats desde el inicio del tema; las notas son relativas al clip. */
  start: number;
  length: number;
  name: string;
  notes: Note[];
}

export interface SongPlan {
  sections: PlannedSection[];
  clips: SongClip[];
}

const CUT_BEATS = 1;
const FILL_BEATS = 1;
const BASS_GATE = 0.7;
const BASS_VARIATION = 0.3;
const CHORD_LEGATO = 0.96;
const DRUM_VARIATION = 0.35;
const REPEAT_VARIATION = 0.15;
// Lo que se corre una nota "en el beat" con humanize y groove.
const TIMING_SLACK = 0.05;

export function composeSong(options: SongOptions): SongPlan {
  const perBar = options.beatsPerBar ?? 4;
  validate(options, perBar);
  const sections = planSections(options.sections, perBar);
  const clips: SongClip[] = [];
  const seen = new Map<SectionKind, number>();
  sections.forEach((section, index) => {
    const repeat = seen.get(section.kind) ?? 0;
    seen.set(section.kind, repeat + 1);
    const next = sections[index + 1];
    const context: SectionContext = {
      section,
      index,
      repeat,
      bars: section.length / perBar,
      perBar,
      seed: sectionSeed(options.seed, index),
      // Sin fill al final del tema ni antes de un drop (ahí va el corte).
      fill: next !== undefined && next.kind !== 'drop',
      cut: next?.kind === 'drop',
    };
    for (const [part, notes] of sectionParts(options, context)) {
      const limit = context.cut ? section.length - CUT_BEATS : section.length;
      const fitted = fitNotes(notes, limit);
      if (fitted.length === 0) continue;
      clips.push({
        part,
        section: index,
        start: section.start,
        length: section.length,
        name: `${section.name} ${PART_LABELS[part]}`,
        notes: fitted,
      });
    }
  });
  return { sections, clips };
}

const PART_LABELS: Record<SongPart, string> = {
  drums: 'Drums',
  bass: 'Bass',
  chords: 'Chords',
  riser: 'Riser',
};

interface SectionContext {
  section: PlannedSection;
  index: number;
  /** Cuántas secciones del mismo tipo hubo antes (0 = la primera). */
  repeat: number;
  bars: number;
  perBar: number;
  seed: number;
  fill: boolean;
  cut: boolean;
}

function validate(options: SongOptions, perBar: number): void {
  if (options.sections.length === 0) throw new RangeError('the song needs at least one section');
  if (!Number.isInteger(perBar / SIXTEENTH) || perBar <= 0) {
    throw new RangeError('beatsPerBar must be a positive multiple of 1/4');
  }
  let total = 0;
  for (const section of options.sections) {
    if (!Number.isInteger(section.bars) || section.bars < 1 || section.bars > MAX_SECTION_BARS) {
      throw new RangeError(`section bars must be an integer from 1 to ${String(MAX_SECTION_BARS)}`);
    }
    total += section.bars;
  }
  if (total > MAX_SONG_BARS) {
    throw new RangeError(
      `the song is ${String(total)} bars; a song can be at most ${String(MAX_SONG_BARS)} bars`,
    );
  }
  if (options.chords.length === 0) throw new RangeError('the song needs at least one chord');
}

function planSections(sections: readonly SongSection[], perBar: number): PlannedSection[] {
  const counts = new Map<SectionKind, number>();
  for (const section of sections) counts.set(section.kind, (counts.get(section.kind) ?? 0) + 1);
  const numbers = new Map<SectionKind, number>();
  let cursor = 0;
  return sections.map((section) => {
    const number = (numbers.get(section.kind) ?? 0) + 1;
    numbers.set(section.kind, number);
    const label = section.kind.charAt(0).toUpperCase() + section.kind.slice(1);
    const planned = {
      kind: section.kind,
      name: (counts.get(section.kind) ?? 0) > 1 ? `${label} ${String(number)}` : label,
      start: cursor,
      length: section.bars * perBar,
    };
    cursor += planned.length;
    return planned;
  });
}

function sectionSeed(seed: number, index: number): number {
  return (seed + Math.imul(index + 1, 0x9e3779b1)) >>> 0;
}

function sectionParts(options: SongOptions, context: SectionContext): [SongPart, Note[]][] {
  const recipe = SECTIONS[context.section.kind];
  const random = createRandom(context.seed);
  const parts: [SongPart, Note[]][] = [];
  const drums = drumPart(options, context, recipe, random);
  if (drums.length > 0) parts.push(['drums', drums]);
  if (recipe.bass) {
    parts.push([
      'bass',
      arrangeBassline(options.chords, {
        bars: context.bars,
        beatsPerBar: context.perBar,
        barsPerChord: options.barsPerChord,
        pattern: options.bassPattern ?? 'offbeat',
        octave: 1,
        gate: BASS_GATE,
        accents: true,
        variation: BASS_VARIATION,
        random,
      }),
    ]);
  }
  const rhythm = recipe.chords === 'drop' ? (options.dropChordRhythm ?? 'stabs') : recipe.chords;
  const chords = arrangeChords(options.chords, {
    bars: context.bars,
    beatsPerBar: context.perBar,
    barsPerChord: options.barsPerChord,
    rhythm,
    octave: 3,
    voicing: 'smooth',
    dynamics: true,
    legato: CHORD_LEGATO,
  });
  parts.push([
    'chords',
    chords.map((note) => ({ ...note, velocity: clampVelocity(note.velocity * recipe.chordLevel) })),
  ]);
  if (recipe.build) {
    const chord = options.chords[0];
    if (chord !== undefined) parts.push(['riser', riser(rootPitch(chord, 3), context)]);
  }
  return parts;
}

function drumPart(
  options: SongOptions,
  context: SectionContext,
  recipe: SectionRecipe,
  random: Random,
): Note[] {
  if (recipe.drums !== null && recipe.drums.length === 0) return [];
  const pattern = generateDrumPattern({
    style: options.style,
    bars: context.bars,
    beatsPerBar: context.perBar,
    tempo: options.tempo ?? 120,
    variation: Math.min(1, DRUM_VARIATION + context.repeat * REPEAT_VARIATION),
    fills: false,
    seed: context.seed,
  });
  const voices =
    recipe.drums === null ? null : new Set<number>(recipe.drums.map((v) => DRUM_VOICES[v]));
  let notes = voices === null ? pattern : pattern.filter((note) => voices.has(note.pitch));
  const length = context.section.length;
  if (recipe.build) notes = [...notes, ...snareRoll(context)];
  if (recipe.crash) {
    notes = notes.filter((note) => !(note.pitch === DRUM_VOICES.crash && note.startTime < 0.5));
    notes.push({ pitch: DRUM_VOICES.crash, startTime: 0, duration: 1, velocity: 112, mute: false });
  }
  if (context.fill) {
    const from = length - FILL_BEATS;
    // El kick sigue en su lugar; el resto deja espacio al fill.
    notes = notes.filter(
      (note) => note.pitch === DRUM_VOICES.kick || note.startTime < from - TIMING_SLACK,
    );
    notes.push(...fill(from, random));
  }
  return notes;
}

/** Redoble de los dos últimos compases del build: semicorcheas, después fusas, en crescendo. */
function snareRoll(context: SectionContext): Note[] {
  const end = context.section.length - (context.cut ? CUT_BEATS : 0);
  const rollBars = Math.min(2, context.bars);
  const start = context.section.length - rollBars * context.perBar;
  const steps: number[] = [];
  for (let time = start; time < end - 1e-6;) {
    steps.push(time);
    const inLastBar = time >= context.section.length - context.perBar - 1e-6 || rollBars === 1;
    time += inLastBar ? SIXTEENTH / 2 : SIXTEENTH;
  }
  return steps.map((time, i) => ({
    pitch: DRUM_VOICES.snare,
    startTime: time,
    duration: SIXTEENTH / 2,
    velocity: clampVelocity(50 + (70 * i) / Math.max(1, steps.length - 1)),
    mute: false,
  }));
}

const FILLS: readonly (readonly DrumVoice[])[] = [
  ['snare', 'snare', 'snare', 'snare'],
  ['highTom', 'highTom', 'midTom', 'lowTom'],
  ['snare', 'snare', 'midTom', 'lowTom'],
];

/** Fill de un beat (cuatro semicorcheas en crescendo), elegido por seed. */
function fill(from: number, random: Random): Note[] {
  const voices = FILLS[Math.floor(random() * FILLS.length)] ?? FILLS[0] ?? [];
  return voices.map((voice, i) => ({
    pitch: DRUM_VOICES[voice],
    startTime: from + i * SIXTEENTH,
    duration: SIXTEENTH,
    velocity: 80 + i * 12,
    mute: false,
  }));
}

/**
 * Riser: pulsos que se aceleran compás a compás (negras, corcheas, semicorcheas, fusas) y suben
 * hasta una octava, en crescendo, hasta el corte.
 */
function riser(base: number, context: SectionContext): Note[] {
  const end = context.section.length - (context.cut ? CUT_BEATS : 0);
  const notes: Note[] = [];
  for (let bar = 0; bar < context.bars; bar += 1) {
    const step = Math.max(SIXTEENTH / 2, 1 / 2 ** bar);
    for (let time = bar * context.perBar; time < (bar + 1) * context.perBar - 1e-6; time += step) {
      if (time >= end - 1e-6) break;
      const progress = time / end;
      notes.push({
        pitch: base + Math.round(12 * progress),
        startTime: time,
        duration: step * 0.9,
        velocity: clampVelocity(60 + 60 * progress),
        mute: false,
      });
    }
  }
  return notes;
}

/** Deja las notas dentro de [0, limit): descarta las que empiezan después y recorta las largas. */
function fitNotes(notes: readonly Note[], limit: number): Note[] {
  return sortNotes(
    notes
      .filter((note) => note.startTime < limit - TIMING_SLACK && note.startTime >= 0)
      .map((note) => ({
        ...note,
        duration: Math.min(note.duration, limit - note.startTime),
      })),
  );
}

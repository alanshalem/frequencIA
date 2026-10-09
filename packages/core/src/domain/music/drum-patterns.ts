import type { Note } from '../model.js';
import { DRUM_VOICES, type DrumVoice } from './drums.js';
import { createRandom } from './random.js';
import { applySwing, humanize, SIXTEENTH, sortNotes } from './rhythm.js';

/*
 * Grillas de 16 semicorcheas (un compás de 4/4). Una columna = 1/16.
 *   X = acento   x = normal   o = ghost   r = redoble (dos fusas)   . = silencio
 * En compases de otra longitud la grilla se repite (3/4 usa los primeros 12 pasos).
 */
const STEPS_PER_GRID = 16;
const VELOCITY: Record<string, number> = { X: 120, x: 100, o: 60, r: 85 };
// humanize = 1 equivale a estos desvíos máximos.
const MAX_VELOCITY_JITTER = 20;
const MAX_TIMING_JITTER_BEATS = 0.03;

export interface DrumStyle {
  label: string;
  /** Rango de BPM habitual del género (orientativo). */
  bpm: readonly [number, number];
  /** Valores por defecto de swing y humanize (0..1). */
  swing: number;
  humanize: number;
  grid: Partial<Record<DrumVoice, string>>;
}

export const DRUM_STYLES = {
  house: {
    label: 'House (four on the floor, open hats en contratiempo)',
    bpm: [120, 128],
    swing: 0,
    humanize: 0.15,
    grid: {
      kick: 'X...x...X...x...',
      clap: '....X.......X...',
      closedHat: 'oo.ooo.ooo.ooo.o',
      openHat: '..x...x...x...x.',
    },
  },
  techno: {
    label: 'Techno (kick constante, hats en semicorcheas)',
    bpm: [125, 135],
    swing: 0,
    humanize: 0.1,
    grid: {
      kick: 'X...x...X...x...',
      clap: '....o.......o...',
      closedHat: 'oxoxoxoxoxoxoxox',
      rim: '...x..x....x..x.',
    },
  },
  trap: {
    label: 'Trap (half-time, snare en el 3, redobles de hats)',
    bpm: [130, 150],
    swing: 0,
    humanize: 0.1,
    grid: {
      kick: 'X......x..x.....',
      snare: '........X.......',
      clap: '........x.......',
      closedHat: 'x.x.x.x.x.x.rrx.',
    },
  },
  dnb: {
    label: 'Drum & bass (two-step)',
    bpm: [170, 176],
    swing: 0,
    humanize: 0.15,
    grid: {
      kick: 'X.........x.....',
      snare: '....X..o....X...',
      closedHat: 'x.x.x.x.x.x.x.x.',
    },
  },
  hiphop: {
    label: 'Hip hop boom bap',
    bpm: [85, 95],
    swing: 0.3,
    humanize: 0.35,
    grid: {
      kick: 'X......x..x.....',
      snare: '....X.......X...',
      closedHat: 'x.x.x.x.x.x.x.x.',
    },
  },
  lofi: {
    label: 'Lo-fi hip hop (swing, ghost notes, humanizado)',
    bpm: [70, 90],
    swing: 0.5,
    humanize: 0.6,
    grid: {
      kick: 'X.....x..x......',
      snare: '....X..o....X..o',
      closedHat: 'x.o.x.o.x.o.x.o.',
    },
  },
  reggaeton: {
    label: 'Reggaetón (dembow)',
    bpm: [88, 100],
    swing: 0,
    humanize: 0.15,
    grid: {
      kick: 'X...x...X...x...',
      snare: '...x..x....x..x.',
      closedHat: 'x.x.x.x.x.x.x.x.',
    },
  },
  breakbeat: {
    label: 'Breakbeat',
    bpm: [120, 140],
    swing: 0.1,
    humanize: 0.3,
    grid: {
      kick: 'X.........X.....',
      snare: '....X..o.o..X..o',
      closedHat: 'x.x.x.x.x.x.x.x.',
    },
  },
} as const satisfies Record<string, DrumStyle>;

export type DrumStyleName = keyof typeof DRUM_STYLES;
export const DRUM_STYLE_NAMES = Object.keys(DRUM_STYLES) as DrumStyleName[];

// Redoble de snare en el último beat del compás de cierre (crescendo).
const FILL = { voice: 'snare' as const, velocities: [70, 85, 100, 115] };

export interface DrumPatternOptions {
  style: DrumStyleName;
  bars: number;
  /** Beats (negras) por compás. 4 para 4/4. Tiene que ser múltiplo de 1/4. */
  beatsPerBar?: number;
  /** 0..1. Default: el del estilo. */
  swing?: number;
  /** 0..1. Default: el del estilo. */
  humanize?: number;
  /** Redoble en el último compás (si hay más de uno). */
  fills?: boolean;
  seed: number;
}

export function generateDrumPattern(options: DrumPatternOptions): Note[] {
  const style: DrumStyle = DRUM_STYLES[options.style];
  const beatsPerBar = options.beatsPerBar ?? 4;
  const stepsPerBar = beatsPerBar / SIXTEENTH;
  if (!Number.isInteger(options.bars) || options.bars < 1) {
    throw new RangeError('bars must be a positive integer');
  }
  if (!Number.isInteger(stepsPerBar) || stepsPerBar < 1) {
    throw new RangeError('beatsPerBar must be a positive multiple of 1/4');
  }

  const notes: Note[] = [];
  for (let bar = 0; bar < options.bars; bar += 1) {
    const barStart = bar * beatsPerBar;
    const isFillBar = (options.fills ?? true) && options.bars > 1 && bar === options.bars - 1;
    for (const [voice, row] of Object.entries(style.grid) as [DrumVoice, string][]) {
      for (let step = 0; step < stepsPerBar; step += 1) {
        const symbol = row[step % STEPS_PER_GRID] ?? '.';
        notes.push(...notesForSymbol(symbol, DRUM_VOICES[voice], barStart + step * SIXTEENTH));
      }
    }
    if (isFillBar) notes.push(...fillNotes(barStart + beatsPerBar - 1));
  }

  const swung = applySwing(dedupe(notes), options.swing ?? style.swing);
  const amount = options.humanize ?? style.humanize;
  const humanized = humanize(
    swung,
    { timing: amount * MAX_TIMING_JITTER_BEATS, velocity: amount * MAX_VELOCITY_JITTER },
    createRandom(options.seed),
  );
  return sortNotes(humanized);
}

function notesForSymbol(symbol: string, pitch: number, start: number): Note[] {
  const velocity = VELOCITY[symbol];
  if (velocity === undefined) return [];
  if (symbol === 'r') {
    const half = SIXTEENTH / 2;
    return [
      { pitch, startTime: start, duration: half, velocity, mute: false },
      { pitch, startTime: start + half, duration: half, velocity: velocity - 15, mute: false },
    ];
  }
  return [{ pitch, startTime: start, duration: SIXTEENTH, velocity, mute: false }];
}

function fillNotes(lastBeatStart: number): Note[] {
  return FILL.velocities.map((velocity, i) => ({
    pitch: DRUM_VOICES[FILL.voice],
    startTime: lastBeatStart + i * SIXTEENTH,
    duration: SIXTEENTH,
    velocity,
    mute: false,
  }));
}

/** Si el fill pisa una nota del patrón (mismo pitch y paso), queda la más fuerte. */
function dedupe(notes: Note[]): Note[] {
  const byKey = new Map<string, Note>();
  for (const note of notes) {
    const key = `${String(note.pitch)}@${note.startTime.toFixed(3)}`;
    const existing = byKey.get(key);
    if (existing === undefined || note.velocity > existing.velocity) byKey.set(key, note);
  }
  return [...byKey.values()];
}

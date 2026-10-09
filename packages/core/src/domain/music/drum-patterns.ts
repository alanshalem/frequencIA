import type { Note } from '../model.js';
import { DRUM_VOICES, type DrumVoice } from './drums.js';
import { applyGroove, GROOVES, type GrooveName } from './groove.js';
import { createRandom, type Random } from './random.js';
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
  /** Groove por defecto (micro-timing y acentos; ver groove.ts). */
  groove: GrooveName;
  /** Variación por compás por defecto (0 = loop idéntico, 1 = mucha). */
  variation: number;
  grid: Partial<Record<DrumVoice, string>>;
}

export const DRUM_STYLES = {
  house: {
    label: 'House (four on the floor, open hats en contratiempo)',
    bpm: [120, 128],
    swing: 0,
    humanize: 0.15,
    groove: 'mpc_56',
    variation: 0.4,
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
    groove: 'techno_push',
    variation: 0.4,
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
    groove: 'tight',
    variation: 0.3,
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
    groove: 'tight',
    variation: 0.3,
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
    groove: 'laid_back',
    variation: 0.3,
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
    groove: 'laid_back',
    variation: 0.5,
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
    groove: 'tight',
    variation: 0.2,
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
    groove: 'mpc_56',
    variation: 0.4,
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
  /** 0..1: resto de azar encima del groove. Default: el del estilo. */
  humanize?: number;
  /** Default: el del estilo. */
  groove?: GrooveName;
  /** 0..1: variaciones por compás (ghost kicks, hats que respiran, cierres de frase). */
  variation?: number;
  /** BPM del set (el groove está en milisegundos). Default 120. */
  tempo?: number;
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

  const variation = options.variation ?? style.variation;
  if (variation < 0 || variation > 1) throw new RangeError('variation must be between 0 and 1');
  const fills = options.fills ?? true;
  // Las variaciones usan su propio azar: con variation 0 el patrón es el mismo de siempre.
  const vary = createRandom((options.seed ^ 0x9e3779b9) >>> 0);
  const notes: Note[] = [];
  for (let bar = 0; bar < options.bars; bar += 1) {
    const barStart = bar * beatsPerBar;
    const barNotes: Note[] = [];
    for (const [voice, row] of Object.entries(style.grid) as [DrumVoice, string][]) {
      for (let step = 0; step < stepsPerBar; step += 1) {
        const symbol = row[step % STEPS_PER_GRID] ?? '.';
        barNotes.push(...notesForSymbol(symbol, DRUM_VOICES[voice], barStart + step * SIXTEENTH));
      }
    }
    const isLastBar = options.bars > 1 && bar === options.bars - 1;
    const isPhraseEnd = bar % 4 === 3 || isLastBar;
    if (variation > 0) {
      const context = { style, barStart, stepsPerBar, isPhraseEnd, odd: bar % 2 === 1 };
      varyBar(barNotes, context, vary, variation);
    }
    if (fills && isLastBar) barNotes.push(...fillNotes(barStart + beatsPerBar - 1));
    // Cierre de frase en clips largos: dos golpes de clap (o snare) antes del compás 5, 9...
    else if (fills && isPhraseEnd && options.bars >= 8) {
      barNotes.push(...phraseFill(style, barStart + beatsPerBar - 2 * SIXTEENTH));
    }
    notes.push(...barNotes);
  }

  const swung = applySwing(dedupe(notes), options.swing ?? style.swing);
  const grooved = applyGroove(swung, GROOVES[options.groove ?? style.groove], {
    tempo: options.tempo ?? 120,
    drums: true,
  });
  const amount = options.humanize ?? style.humanize;
  const humanized = humanize(
    grooved,
    { timing: amount * MAX_TIMING_JITTER_BEATS, velocity: amount * MAX_VELOCITY_JITTER },
    createRandom(options.seed),
  );
  return sortNotes(humanized);
}

interface BarContext {
  style: DrumStyle;
  barStart: number;
  stepsPerBar: number;
  isPhraseEnd: boolean;
  odd: boolean;
}

/**
 * Variaciones de un compás sin tocar lo que sostiene el groove (kicks en los beats, clap y
 * snare principales): hats que respiran, ghost kicks, open hat al cierre de la frase y
 * respuestas de percusión en los compases pares.
 */
function varyBar(notes: Note[], bar: BarContext, random: Random, amount: number): void {
  const { grid } = bar.style;
  const at = (step: number): number => bar.barStart + step * SIXTEENTH;
  const indexOf = (pitch: number, step: number): number =>
    notes.findIndex((note) => note.pitch === pitch && Math.abs(note.startTime - at(step)) < 1e-9);
  const add = (voice: DrumVoice, step: number, velocity: number): void => {
    if (step < bar.stepsPerBar && indexOf(DRUM_VOICES[voice], step) === -1) {
      notes.push({
        pitch: DRUM_VOICES[voice],
        startTime: at(step),
        duration: SIXTEENTH,
        velocity: Math.round(velocity),
        mute: false,
      });
    }
  };
  const pick = (steps: readonly number[]): number =>
    steps[Math.floor(random() * steps.length)] ?? steps[0] ?? 0;

  if (grid.closedHat !== undefined) {
    // El compás entero sube o baja un poco (los hats "respiran") y se caen algunos golpes.
    const breath = Math.round((random() * 2 - 1) * 6 * amount);
    let dropped = 0;
    for (let i = notes.length - 1; i >= 0; i -= 1) {
      const note = notes[i];
      if (note?.pitch !== DRUM_VOICES.closedHat) continue;
      const step = Math.round((note.startTime - bar.barStart) / SIXTEENTH);
      if (step % 4 !== 0 && dropped < 2 && random() < 0.07 * amount) {
        notes.splice(i, 1);
        dropped += 1;
      } else {
        note.velocity = Math.min(127, Math.max(1, note.velocity + breath));
      }
    }
  }
  if (grid.kick !== undefined && random() < 0.45 * amount) {
    add('kick', pick([3, 7, 11, 14, 15]), 52 + random() * 12);
  }
  if (bar.isPhraseEnd && grid.closedHat !== undefined && random() < 0.5 + 0.5 * amount) {
    const step = bar.stepsPerBar - 2;
    const closed = indexOf(DRUM_VOICES.closedHat, step);
    if (closed !== -1) notes.splice(closed, 1);
    add('openHat', step, 92);
  }
  if (bar.odd && random() < 0.5 * amount) {
    add('rim', pick([9, 13, 15]), 66 + random() * 14);
  }
}

function phraseFill(style: DrumStyle, start: number): Note[] {
  const pitch = style.grid.clap === undefined ? DRUM_VOICES.snare : DRUM_VOICES.clap;
  return [72, 88].map((velocity, i) => ({
    pitch,
    startTime: start + i * SIXTEENTH,
    duration: SIXTEENTH,
    velocity,
    mute: false,
  }));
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

import type { Note } from '../model.js';
import { createRandom, type Random } from '../music/random.js';
import { clampVelocity } from '../music/rhythm.js';
import type { DrumOneShot, Sample, SampleCategory } from './samples.js';

/** Quick Loop: ideas al azar con samples de la librería, reproducibles por seed. */
export interface QuickLoopOptions {
  tempo: number;
  bars: number;
  categories: readonly SampleCategory[];
  seed: number;
  /** Batería como loop, como kit de one-shots, o lo que salga (default). */
  drums?: 'auto' | 'loop' | 'kit';
}

export type QuickLoopPart =
  | { type: 'loop'; category: SampleCategory; sample: Sample; trackName: string }
  | {
      type: 'one-shot';
      category: 'drums';
      voice: DrumOneShot;
      sample: Sample;
      trackName: string;
      notes: Note[];
    };

export interface QuickLoopPlan {
  seed: number;
  tempo: number;
  bars: number;
  parts: QuickLoopPart[];
  /** Categorías pedidas para las que la librería no tiene samples que sirvan. */
  missing: SampleCategory[];
}

/** Simpler toca el sample sin transponer en C3. */
export const SIMPLER_ROOT = 60;
/** Tolerancia de tempo para elegir loops (±15 %, también a la mitad o al doble). */
const TEMPO_TOLERANCE = Math.log2(1.15);

const TRACK_NAMES: Record<SampleCategory, string> = {
  drums: 'QL Drums',
  bass: 'QL Bass',
  melodic: 'QL Melodic',
  fx: 'QL FX',
};

function pick<T>(random: Random, items: readonly T[]): T | undefined {
  return items[Math.floor(random() * items.length)];
}

/** Distancia de tempo en octavas, tomando el mejor de mitad / igual / doble. */
function tempoDistance(bpm: number, tempo: number): number {
  return Math.min(...[0.5, 1, 2].map((factor) => Math.abs(Math.log2((bpm * factor) / tempo))));
}

/** Loops que encajan con el tempo; si no hay, los que no dicen su BPM. */
function loopCandidates(loops: readonly Sample[], tempo: number): Sample[] {
  const fitting = loops.filter(
    (sample) => sample.bpm !== null && tempoDistance(sample.bpm, tempo) <= TEMPO_TOLERANCE,
  );
  return fitting.length > 0 ? fitting : loops.filter((sample) => sample.bpm === null);
}

// Patrones de one-shots en semicorcheas (16 por compás de 4/4): x = golpe, X = acento.
const VOICE_PATTERNS: Record<'kick' | 'backbeat' | 'hihat', string[]> = {
  kick: ['X...X...X...X...', 'X.....x.X.......', 'X...X...X...X.x.', 'X..x..X...X.....'],
  backbeat: ['....X.......X...', '....X.......X..x', '....X..x....X...'],
  hihat: ['..x...x...x...x.', 'x.x.x.x.x.x.x.x.', 'xxXxxxXxxxXxxxXx', '..x.x.x...x.x.x.'],
};

function patternNotes(pattern: string, bars: number, beatsPerBar: number, random: Random): Note[] {
  const steps = Math.round(beatsPerBar * 4);
  const notes: Note[] = [];
  for (let bar = 0; bar < bars; bar += 1) {
    for (let step = 0; step < steps; step += 1) {
      const hit = pattern[step % pattern.length];
      if (hit !== 'x' && hit !== 'X') continue;
      notes.push({
        pitch: SIMPLER_ROOT,
        startTime: bar * beatsPerBar + step * 0.25,
        duration: 0.25,
        velocity: clampVelocity((hit === 'X' ? 112 : 88) + (random() * 2 - 1) * 8),
        mute: false,
      });
    }
  }
  return notes;
}

function drumKit(
  samples: readonly Sample[],
  random: Random,
  bars: number,
  beatsPerBar: number,
): QuickLoopPart[] | null {
  const byVoice = (voice: DrumOneShot): Sample[] =>
    samples.filter((sample) => sample.kind === 'one-shot' && sample.drum === voice);
  const kick = pick(random, byVoice('kick'));
  const backbeat = pick(random, [...byVoice('snare'), ...byVoice('clap')]);
  const hihat = pick(random, byVoice('hihat'));
  if (kick === undefined || backbeat === undefined || hihat === undefined) return null;
  const voices: [DrumOneShot, Sample, keyof typeof VOICE_PATTERNS, string][] = [
    ['kick', kick, 'kick', 'QL Kick'],
    [
      backbeat.drum ?? 'snare',
      backbeat,
      'backbeat',
      backbeat.drum === 'clap' ? 'QL Clap' : 'QL Snare',
    ],
    ['hihat', hihat, 'hihat', 'QL Hihat'],
  ];
  return voices.map(([voice, sample, family, trackName]) => ({
    type: 'one-shot' as const,
    category: 'drums' as const,
    voice,
    sample,
    trackName,
    notes: patternNotes(pick(random, VOICE_PATTERNS[family]) ?? '', bars, beatsPerBar, random),
  }));
}

/**
 * Elige los samples de cada categoría. Determinístico: la misma seed y la misma librería
 * dan el mismo resultado (los candidatos se ordenan por id antes de sortear).
 */
export function planQuickLoop(
  library: readonly Sample[],
  options: QuickLoopOptions,
  beatsPerBar = 4,
): QuickLoopPlan {
  const random = createRandom(options.seed);
  const samples = [...library].sort((a, b) => a.id - b.id);
  const parts: QuickLoopPart[] = [];
  const missing: SampleCategory[] = [];
  for (const category of options.categories) {
    const loops = loopCandidates(
      samples.filter((sample) => sample.kind === 'loop' && sample.category === category),
      options.tempo,
    );
    if (category === 'drums') {
      const mode = options.drums ?? 'auto';
      const useKit = mode === 'kit' || (mode === 'auto' && (loops.length === 0 || random() < 0.5));
      const kit = useKit ? drumKit(samples, random, options.bars, beatsPerBar) : null;
      if (kit !== null) {
        parts.push(...kit);
        continue;
      }
      if (mode === 'kit') {
        missing.push(category);
        continue;
      }
    }
    const sample = pick(random, loops);
    if (sample === undefined) missing.push(category);
    else parts.push({ type: 'loop', category, sample, trackName: TRACK_NAMES[category] });
  }
  return { seed: options.seed, tempo: options.tempo, bars: options.bars, parts, missing };
}

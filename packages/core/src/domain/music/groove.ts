import type { Note } from '../model.js';
import { DRUM_VOICES, type DrumVoice } from './drums.js';
import { jitter, type Random } from './random.js';
import { clampVelocity, SIXTEENTH } from './rhythm.js';

/*
 * Groove: lo que hace que un patrón no suene a máquina. No es azar: es micro-timing constante
 * por instrumento (los hats un poco atrás, el clap un toque tarde, el kick clavado), swing de
 * semicorcheas al estilo MPC y acentos según la posición en el beat. Encima va un resto chico
 * de azar (humanize) para que dos compases no sean idénticos.
 */

export interface GrooveTemplate {
  label: string;
  /** Swing de semicorcheas como en una MPC: 50 = recto, 66 = tresillo. */
  swing: number;
  /** Milisegundos de atraso (+) o adelanto (-) por instrumento; `other` = notas no de batería. */
  push: Partial<Record<DrumVoice | 'other', number>>;
  /** Velocity relativa según la semicorchea dentro del beat: [1, e, &, a]. */
  accents: readonly [number, number, number, number];
}

export const GROOVES = {
  straight: { label: 'Recto, sin groove', swing: 50, push: {}, accents: [1, 1, 1, 1] },
  tight: {
    label: 'Ajustado: casi recto, hats y clap apenas atrás',
    swing: 52,
    push: { closedHat: 3, clap: 2, snare: 2 },
    accents: [1, 0.9, 0.96, 0.88],
  },
  techno_push: {
    label: 'Techno: kick clavado, hats y percusión atrás, acentos en las corcheas',
    swing: 53,
    push: { closedHat: 6, openHat: 4, clap: 4, rim: 3, shaker: 8, other: 2 },
    accents: [1, 0.84, 0.95, 0.8],
  },
  mpc_56: {
    label: 'MPC 56%: swing de house clásico',
    swing: 56,
    push: { clap: 3, snare: 3 },
    accents: [1, 0.82, 0.94, 0.8],
  },
  shuffle: {
    label: 'Shuffle 60%: house con mucho rebote',
    swing: 60,
    push: { closedHat: 5, openHat: 3 },
    accents: [1, 0.8, 0.95, 0.78],
  },
  laid_back: {
    label: 'Laid back: todo menos el kick un poco atrás (hip hop, lo-fi)',
    swing: 50,
    push: { closedHat: 12, clap: 10, snare: 10, rim: 8, other: 8 },
    accents: [1, 0.85, 0.92, 0.8],
  },
} as const satisfies Record<string, GrooveTemplate>;

export type GrooveName = keyof typeof GROOVES;
export const GROOVE_NAMES = Object.keys(GROOVES) as GrooveName[];

const VOICE_BY_PITCH = new Map<number, DrumVoice>(
  (Object.entries(DRUM_VOICES) as [DrumVoice, number][]).map(([voice, pitch]) => [pitch, voice]),
);
// Una nota "está en la grilla" si cae a menos de esto de una semicorchea.
const ON_GRID = 0.02;

export interface GrooveOptions {
  /** BPM del set: el push está en milisegundos. */
  tempo: number;
  /** true = las notas son de batería (el push depende del instrumento). */
  drums?: boolean;
  /** 0..1: cuánto del groove se aplica. Default 1. */
  amount?: number;
  /** Resto de azar encima del groove (reproducible con la seed). */
  residual?: { random: Random; timingMs: number; velocity: number };
}

/** Aplica el groove: swing, push por instrumento, acentos y un resto chico de azar. */
export function applyGroove(
  notes: readonly Note[],
  groove: GrooveTemplate,
  options: GrooveOptions,
): Note[] {
  const amount = options.amount ?? 1;
  if (amount < 0 || amount > 1) throw new RangeError('groove amount must be between 0 and 1');
  const beatsPerMs = options.tempo / 60 / 1000;
  return notes.map((note) => {
    const position = note.startTime / SIXTEENTH;
    const step = Math.round(position);
    const onGrid = Math.abs(position - step) < ON_GRID;
    const voice = options.drums === true ? VOICE_BY_PITCH.get(note.pitch) : undefined;
    const pushMs = (voice === undefined ? groove.push.other : groove.push[voice]) ?? 0;

    let start = note.startTime + pushMs * beatsPerMs * amount;
    let velocity = note.velocity;
    if (onGrid) {
      // Swing MPC: la segunda semicorchea de cada corchea cae al swing% de la corchea.
      if (step % 2 === 1) start += ((groove.swing / 100) * 2 * SIXTEENTH - SIXTEENTH) * amount;
      const accent = groove.accents[step % 4] ?? 1;
      velocity *= 1 + (accent - 1) * amount;
    }
    if (options.residual !== undefined) {
      const { random, timingMs, velocity: spread } = options.residual;
      start += jitter(random, timingMs) * beatsPerMs;
      velocity += jitter(random, spread);
    }
    return { ...note, startTime: Math.max(0, start), velocity: clampVelocity(velocity) };
  });
}

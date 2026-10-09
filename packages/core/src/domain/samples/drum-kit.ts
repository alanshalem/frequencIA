import { DRUM_VOICES } from '../music/drums.js';
import type { DrumOneShot, Sample } from './samples.js';

/** Un pad de Drum Rack: qué sample, en qué nota y con qué choke group. */
export interface DrumPad {
  sample: Sample;
  note: number;
  name: string;
  /** Hats abierto y cerrado comparten grupo: uno corta al otro, como en una batería real. */
  chokeGroup?: number;
}

const HAT_CHOKE_GROUP = 1;
// Notas libres para percusión, en el orden del mapa General MIDI.
const PERCUSSION_NOTES = [37, 41, 43, 45, 47, 49, 50, 51, 54, 56, 70, 40, 48, 52, 53, 55];
const LABELS: Record<DrumOneShot, string> = {
  kick: 'Kick',
  snare: 'Snare',
  clap: 'Clap',
  hihat: 'Hihat',
  percussion: 'Perc',
};

function isOpenHat(sample: Sample): boolean {
  return /\bopen\b|\boh\b/i.test(sample.name);
}

/** Nota General MIDI que corresponde a un one-shot (la que usa write_drum_pattern). */
export function drumNote(sample: Sample): number | null {
  switch (sample.drum) {
    case 'kick':
      return DRUM_VOICES.kick;
    case 'snare':
      return DRUM_VOICES.snare;
    case 'clap':
      return DRUM_VOICES.clap;
    case 'hihat':
      return isOpenHat(sample) ? DRUM_VOICES.openHat : DRUM_VOICES.closedHat;
    default:
      return null;
  }
}

/**
 * Pads para un Drum Rack. Si se pide una nota (`notes[i]`), se usa; si no, la de su voz en el
 * mapa General MIDI; y si esa ya está ocupada (dos kicks) o no tiene voz, la próxima nota libre
 * de percusión.
 */
export function assignDrumPads(
  samples: readonly Sample[],
  notes: readonly (number | undefined)[] = [],
): DrumPad[] {
  const used = new Set(notes.filter((note): note is number => note !== undefined));
  const free = (): number => {
    const note = PERCUSSION_NOTES.find((candidate) => !used.has(candidate));
    if (note === undefined) throw new RangeError('no free pads left (16 at most)');
    return note;
  };
  return samples.map((sample, index) => {
    const requested = notes[index];
    const natural = drumNote(sample);
    const note = requested ?? (natural !== null && !used.has(natural) ? natural : free());
    used.add(note);
    const hat = note === DRUM_VOICES.closedHat || note === DRUM_VOICES.openHat;
    return {
      sample,
      note,
      name: sample.drum === null ? sample.name : LABELS[sample.drum],
      ...(hat ? { chokeGroup: HAT_CHOKE_GROUP } : {}),
    };
  });
}

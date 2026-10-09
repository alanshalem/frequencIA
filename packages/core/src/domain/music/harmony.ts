// Escalas, acordes (grados romanos o cifrado americano) y voicings con conducción de voces.

export const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
  harmonic_minor: [0, 2, 3, 5, 7, 8, 11],
  melodic_minor: [0, 2, 3, 5, 7, 9, 11],
} as const;

export type ScaleName = keyof typeof SCALES;
export const SCALE_NAMES = Object.keys(SCALES) as ScaleName[];

const LETTERS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** "A", "F#", "Bb" → clase de altura 0..11. */
export function pitchClass(name: string): number {
  const match = /^([A-Ga-g])([#♯b♭]?)$/.exec(name.trim());
  if (match === null) throw new Error(`Invalid key "${name}": use a note like A, F# or Bb`);
  const [, letter = 'C', accidental = ''] = match;
  const shift = accidental === '#' || accidental === '♯' ? 1 : accidental === '' ? 0 : -1;
  return ((((LETTERS[letter.toUpperCase()] ?? 0) + shift) % 12) + 12) % 12;
}

/** Intervalos de cada calidad de acorde, desde la fundamental. */
const QUALITIES = {
  major: [0, 4, 7],
  minor: [0, 3, 7],
  dim: [0, 3, 6],
  aug: [0, 4, 8],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  dom7: [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  min7: [0, 3, 7, 10],
  m7b5: [0, 3, 6, 10],
  dim7: [0, 3, 6, 9],
} as const;

export type ChordQuality = keyof typeof QUALITIES;

export interface Chord {
  /** Clase de altura de la fundamental (0..11). */
  root: number;
  quality: ChordQuality;
  /** Intervalos desde la fundamental. */
  intervals: readonly number[];
  symbol: string;
}

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'] as const;
const ROMAN_PATTERN =
  /^([b#♭♯]?)(VII|VI|IV|V|III|II|I|vii|vi|iv|v|iii|ii|i)(°|o|ø|\+|maj7|M7|m7|7|sus2|sus4|dim7|dim|aug)?$/;
const SYMBOL_PATTERN =
  /^([A-Ga-g][#♯b♭]?)(m7b5|maj7|M7|m7|min7|dim7|dim|aug|sus2|sus4|7|m|min|°|\+)?$/;

/**
 * Un acorde en una tonalidad. Acepta grados romanos ("i", "VI", "V7", "bVII", "ii°") o
 * cifrado americano ("Am", "F", "G7", "Cmaj7"). En los romanos, la fundamental sale de la
 * escala y la calidad de la mayúscula/minúscula y el sufijo (como se escribe en armonía).
 */
export function parseChord(text: string, key: string, scale: ScaleName): Chord {
  const trimmed = text.trim();
  const roman = ROMAN_PATTERN.exec(trimmed);
  if (roman !== null) {
    const [, accidental = '', numeral = 'I', suffix = ''] = roman;
    const degree = ROMAN.indexOf(numeral.toUpperCase() as (typeof ROMAN)[number]);
    const shift = accidental === '' ? 0 : accidental === '#' || accidental === '♯' ? 1 : -1;
    const root = (pitchClass(key) + (SCALES[scale][degree] ?? 0) + shift + 12) % 12;
    const lower = numeral === numeral.toLowerCase();
    return chord(root, romanQuality(lower, suffix), trimmed);
  }
  const symbol = SYMBOL_PATTERN.exec(trimmed);
  if (symbol !== null) {
    const [, rootName = 'C', suffix = ''] = symbol;
    return chord(pitchClass(rootName), symbolQuality(suffix), trimmed);
  }
  throw new Error(`Invalid chord "${text}": use roman numerals (i, VI, V7) or names (Am, F, G7)`);
}

function chord(root: number, quality: ChordQuality, symbol: string): Chord {
  return { root, quality, intervals: QUALITIES[quality], symbol };
}

function romanQuality(lower: boolean, suffix: string): ChordQuality {
  switch (suffix) {
    case '°':
    case 'o':
    case 'dim':
      return 'dim';
    case 'ø':
      return 'm7b5';
    case 'dim7':
      return 'dim7';
    case '+':
    case 'aug':
      return 'aug';
    case 'maj7':
    case 'M7':
      return 'maj7';
    case 'm7':
      return 'min7';
    case '7':
      return lower ? 'min7' : 'dom7';
    case 'sus2':
      return 'sus2';
    case 'sus4':
      return 'sus4';
    default:
      return lower ? 'minor' : 'major';
  }
}

function symbolQuality(suffix: string): ChordQuality {
  switch (suffix) {
    case 'm':
    case 'min':
      return 'minor';
    case 'm7':
    case 'min7':
      return 'min7';
    case 'maj7':
    case 'M7':
      return 'maj7';
    case '7':
      return 'dom7';
    case 'dim':
    case '°':
      return 'dim';
    case 'dim7':
      return 'dim7';
    case 'm7b5':
      return 'm7b5';
    case 'aug':
    case '+':
      return 'aug';
    case 'sus2':
      return 'sus2';
    case 'sus4':
      return 'sus4';
    default:
      return 'major';
  }
}

/** MIDI de la fundamental en una octava de Ableton (C3 = 60 → octava 3). */
export function rootPitch(chordValue: Chord, octave: number): number {
  return (octave + 2) * 12 + chordValue.root;
}

/** Acorde en posición cerrada desde la fundamental, en la octava pedida. */
export function closeVoicing(chordValue: Chord, octave: number): number[] {
  const root = rootPitch(chordValue, octave);
  return chordValue.intervals.map((interval) => root + interval);
}

/**
 * Posición abierta (para pads): fundamental abajo, la quinta y el resto una octava arriba.
 * C mayor → C3 G3 E4.
 */
export function openVoicing(chordValue: Chord, octave: number): number[] {
  const root = rootPitch(chordValue, octave);
  const [, third, fifth, ...rest] = chordValue.intervals;
  const upper = [third, ...rest].filter((interval) => interval !== undefined);
  return [
    root,
    ...(fifth === undefined ? [] : [root + fifth]),
    ...upper.map((i) => root + i + 12),
  ].sort((a, b) => a - b);
}

/**
 * Elige la inversión que menos se mueve respecto del acorde anterior (conducción de voces),
 * dentro de un registro razonable para acordes (alrededor de C3..C5).
 */
export function voiceLeadingVoicing(
  chordValue: Chord,
  previous: readonly number[] | null,
  octave: number,
): number[] {
  const base = closeVoicing(chordValue, octave);
  if (previous === null || previous.length === 0) return base;
  const candidates: number[][] = [];
  for (let inversion = 0; inversion < base.length; inversion += 1) {
    const inverted = base
      .map((pitch, i) => (i < inversion ? pitch + 12 : pitch))
      .sort((a, b) => a - b);
    for (const shift of [-12, 0, 12]) candidates.push(inverted.map((pitch) => pitch + shift));
  }
  const center = previous.reduce((sum, pitch) => sum + pitch, 0) / previous.length;
  const cost = (voicing: number[]): number => {
    const mean = voicing.reduce((sum, pitch) => sum + pitch, 0) / voicing.length;
    return (
      Math.abs(mean - center) + (Math.min(...voicing) < 45 || Math.max(...voicing) > 84 ? 100 : 0)
    );
  };
  return candidates.reduce((best, candidate) => (cost(candidate) < cost(best) ? candidate : best));
}

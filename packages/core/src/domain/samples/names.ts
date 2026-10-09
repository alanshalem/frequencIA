import type { DrumOneShot, SampleCategory, SampleKind } from './samples.js';

/** Lo que se infiere de la ruta de un sample (sin abrir el archivo). */
export interface SampleFacts {
  name: string;
  tags: string[];
  bpm: number | null;
  key: string | null;
  kind: SampleKind;
  category: SampleCategory | null;
  drum: DrumOneShot | null;
}

const MIN_BPM = 50;
const MAX_BPM = 250;
/** Un sample sin BPM más corto que esto se toma como one-shot. */
const ONE_SHOT_MAX_SEC = 1.5;

// Sin \b: el guion bajo cuenta como letra y "120BPM_Am" no matchearía.
const BPM_PATTERNS = [
  /(?:^|[^\d.])(\d{2,3}(?:\.\d+)?)\s*[-_]?\s*bpm(?![a-z])/i,
  /(?:^|[^a-z])bpm\s*[-_:]?\s*(\d{2,3})(?!\d)/i,
];

export function parseBpm(text: string): number | null {
  for (const pattern of BPM_PATTERNS) {
    const value = Number(pattern.exec(text)?.[1]);
    if (value >= MIN_BPM && value <= MAX_BPM) return value;
  }
  return null;
}

const ACCIDENTAL: Record<string, string> = { '#': '#', '♯': '#', b: 'b', '♭': 'b' };
// La nota va en mayúscula y la calidad en minúscula: así "Am" es una tonalidad y "AM", no.
const KEY_TOKEN = /^([A-G])([#♯b♭]?)(m|min|minor|maj|major)$/;
const NOTE_TOKEN = /^([A-G])([#♯b♭]?)$/;

function formatKey(note: string, accidental: string, quality: string): string {
  const minor = quality === 'm' || quality.startsWith('min');
  return `${note}${ACCIDENTAL[accidental] ?? ''}${minor ? 'm' : ''}`;
}

/** "Bass Am 120bpm" → "Am"; "Pad F# minor" → "F#m"; "Keys Cmaj" → "C". Una nota sola no cuenta. */
export function parseKey(text: string): string | null {
  const tokens = text.split(/[\s_\-.,()[\]]+/).filter(Boolean);
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i] ?? '';
    const match = KEY_TOKEN.exec(token);
    if (match !== null) return formatKey(match[1] ?? '', match[2] ?? '', match[3] ?? '');
    const note = NOTE_TOKEN.exec(token);
    const next = tokens[i + 1]?.toLowerCase();
    if (
      note !== null &&
      (next === 'minor' || next === 'major' || next === 'min' || next === 'maj')
    ) {
      return formatKey(note[1] ?? '', note[2] ?? '', next);
    }
  }
  return null;
}

function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9#]+/)
    .filter((word) => word.length > 0);
}

const DRUM_WORDS: Record<DrumOneShot, string[]> = {
  kick: ['kick', 'kicks', 'bd', 'bassdrum'],
  snare: ['snare', 'snares', 'sd'],
  clap: ['clap', 'claps'],
  hihat: ['hihat', 'hihats', 'hat', 'hats', 'hh', 'openhat', 'closedhat'],
  percussion: [
    'perc',
    'percs',
    'percussion',
    'shaker',
    'tom',
    'toms',
    'rim',
    'conga',
    'bongo',
    'cymbal',
    'ride',
    'crash',
    'tambourine',
    'cowbell',
  ],
};

const CATEGORY_WORDS: Record<SampleCategory, string[]> = {
  drums: [
    'drum',
    'drums',
    'beat',
    'beats',
    'break',
    'breaks',
    'breakbeat',
    'top',
    'tops',
    'groove',
    ...Object.values(DRUM_WORDS).flat(),
  ],
  bass: ['bass', 'basses', 'sub', 'bassline', '808'],
  melodic: [
    'keys',
    'piano',
    'synth',
    'synths',
    'guitar',
    'chord',
    'chords',
    'lead',
    'leads',
    'pad',
    'pads',
    'tonal',
    'melody',
    'melodic',
    'arp',
    'pluck',
    'plucks',
    'vocal',
    'vocals',
    'vox',
    'strings',
    'brass',
    'organ',
    'rhodes',
  ],
  fx: [
    'fx',
    'sfx',
    'texture',
    'textures',
    'riser',
    'risers',
    'impact',
    'sweep',
    'noise',
    'foley',
    'ambience',
    'atmos',
    'atmosphere',
    'downlifter',
    'uplifter',
  ],
};

// "Bass Drum" es un kick: la batería se evalúa antes que el bajo. "FX" explícito gana siempre.
const CATEGORY_ORDER: SampleCategory[] = ['drums', 'bass', 'melodic', 'fx'];

export function categorize(tokens: readonly string[]): SampleCategory | null {
  const set = new Set(tokens);
  if (set.has('fx') || set.has('sfx')) return 'fx';
  if (set.has('bass') && set.has('drum')) return 'drums';
  return (
    CATEGORY_ORDER.find((category) => CATEGORY_WORDS[category].some((w) => set.has(w))) ?? null
  );
}

export function drumVoice(tokens: readonly string[]): DrumOneShot | null {
  const set = new Set(tokens);
  if (set.has('bass') && set.has('drum')) return 'kick';
  if (set.has('hi') && set.has('hat')) return 'hihat';
  return (
    (Object.keys(DRUM_WORDS) as DrumOneShot[]).find((voice) =>
      DRUM_WORDS[voice].some((word) => set.has(word)),
    ) ?? null
  );
}

/**
 * Datos de un sample a partir de su ruta relativa a la carpeta de la librería
 * ("Loops/Drums/Full/80s Beat 90 bpm.wav") y su duración, si se pudo leer.
 */
export function analyzeSample(relativePath: string, durationSec: number | null): SampleFacts {
  const parts = relativePath.split(/[\\/]+/).filter(Boolean);
  const file = parts.at(-1) ?? relativePath;
  const name = file.replace(/\.[^.]+$/, '');
  const tags = [...new Set(parts.slice(0, -1).flatMap(words))];
  const tokens = [...tags, ...words(name)];
  const bpm = parseBpm(name);
  // Un multisample es una nota de un instrumento: se toca, no se loopea.
  const oneShotFolder =
    tokens.some((token) => token === 'multisample' || token === 'multisamples') ||
    tokens.includes('oneshot') ||
    tokens.includes('oneshots') ||
    (tokens.includes('one') && (tokens.includes('shot') || tokens.includes('shots')));
  const kind: SampleKind =
    bpm !== null || tokens.includes('loop') || tokens.includes('loops')
      ? 'loop'
      : oneShotFolder || durationSec === null || durationSec < ONE_SHOT_MAX_SEC
        ? 'one-shot'
        : 'loop';
  const category = categorize(tokens);
  return {
    name,
    tags,
    bpm,
    key: parseKey(name),
    kind,
    category,
    drum: kind === 'one-shot' && category === 'drums' ? (drumVoice(tokens) ?? 'percussion') : null,
  };
}

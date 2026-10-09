// Samples de la librería del usuario: qué se sabe de cada archivo y cómo se buscan.

export type SampleKind = 'loop' | 'one-shot';

export const SAMPLE_CATEGORIES = ['drums', 'bass', 'melodic', 'fx'] as const;
export type SampleCategory = (typeof SAMPLE_CATEGORIES)[number];

/** Voces de batería que se reconocen en one-shots (por carpeta o nombre). */
export const DRUM_ONE_SHOTS = ['kick', 'snare', 'clap', 'hihat', 'percussion'] as const;
export type DrumOneShot = (typeof DRUM_ONE_SHOTS)[number];

export interface Sample {
  id: number;
  /** Ruta absoluta del archivo. */
  path: string;
  /** Nombre sin extensión. */
  name: string;
  /** Carpeta de la librería que lo contiene (la que agregó el usuario). */
  root: string;
  /** Palabras de las carpetas entre la raíz y el archivo, en minúsculas. */
  tags: string[];
  bpm: number | null;
  /** "Am", "F#", "Bbm"... null si el nombre no la dice. */
  key: string | null;
  durationSec: number | null;
  kind: SampleKind;
  category: SampleCategory | null;
  /** Solo en one-shots de batería. */
  drum: DrumOneShot | null;
}

export interface SampleQuery {
  /** Palabras que tienen que aparecer en el nombre o los tags. */
  text?: string;
  kind?: SampleKind;
  category?: SampleCategory;
  drum?: DrumOneShot;
  bpmMin?: number;
  bpmMax?: number;
  key?: string;
  limit?: number;
}

/** Puerto hacia el índice de samples (SQLite en la app; en memoria en tests). */
export interface SampleRepository {
  search(query: SampleQuery): Promise<Sample[]>;
  get(id: number): Promise<Sample | null>;
  count(): Promise<number>;
}

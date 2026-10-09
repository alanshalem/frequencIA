import { opendir, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { setImmediate as yieldToEventLoop } from 'node:timers/promises';

import { analyzeSample } from '@frequencia/core';
import { parseFile } from 'music-metadata';

import type { SampleDatabase } from './database.js';

export const AUDIO_EXTENSIONS = ['.wav', '.aif', '.aiff', '.flac', '.mp3', '.ogg', '.m4a'];
/** Archivos por transacción (y cada cuántos se cede el event loop). */
const BATCH = 200;

export interface IndexProgress {
  folder: string;
  scanned: number;
  indexed: number;
  /** Archivo que se está leyendo (para mostrar en la UI). */
  current: string | null;
}

export interface IndexResult {
  added: number;
  updated: number;
  removed: number;
  unchanged: number;
  /** Archivos que no se pudieron leer (se indexan sin duración). */
  unreadable: number;
}

export type DurationReader = (path: string) => Promise<number | null>;

/** Duración en segundos leyendo solo el header del archivo. */
export async function readDuration(path: string): Promise<number | null> {
  try {
    const metadata = await parseFile(path, { duration: false, skipCovers: true });
    return metadata.format.duration ?? null;
  } catch {
    return null;
  }
}

async function* audioFiles(folder: string): AsyncGenerator<string> {
  const directory = await opendir(folder);
  for await (const entry of directory) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) {
      yield* audioFiles(path);
    } else if (
      entry.isFile() &&
      AUDIO_EXTENSIONS.some((extension) => entry.name.toLowerCase().endsWith(extension))
    ) {
      yield path;
    }
  }
}

/**
 * Indexa una carpeta: lee solo los archivos nuevos o cambiados (por tamaño y fecha) y
 * borra del índice los que ya no están. Se puede cancelar con `signal`.
 */
export async function indexFolder(
  database: SampleDatabase,
  folder: string,
  options: {
    onProgress?: (progress: IndexProgress) => void;
    signal?: AbortSignal;
    readDuration?: DurationReader;
  } = {},
): Promise<IndexResult> {
  const read = options.readDuration ?? readDuration;
  const known = database.fileStamps(folder);
  const seen = new Set<string>();
  const result: IndexResult = { added: 0, updated: 0, removed: 0, unchanged: 0, unreadable: 0 };
  const progress: IndexProgress = { folder, scanned: 0, indexed: 0, current: null };
  let pending: Parameters<SampleDatabase['upsert']>[0][] = [];
  const flush = (): void => {
    const batch = pending;
    pending = [];
    database.transaction(() => {
      for (const record of batch) database.upsert(record);
    });
  };

  for await (const path of audioFiles(folder)) {
    options.signal?.throwIfAborted();
    seen.add(path);
    progress.scanned += 1;
    const info = await stat(path);
    const stamp = { size: info.size, mtime: Math.round(info.mtimeMs) };
    const previous = known.get(path);
    if (previous?.size === stamp.size && previous.mtime === stamp.mtime) {
      result.unchanged += 1;
    } else {
      progress.current = path;
      const duration = await read(path);
      if (duration === null) result.unreadable += 1;
      pending.push({
        path,
        root: folder,
        durationSec: duration,
        ...analyzeSample(relative(folder, path), duration),
        ...stamp,
      });
      if (previous === undefined) result.added += 1;
      else result.updated += 1;
      progress.indexed += 1;
    }
    if (progress.scanned % BATCH === 0) {
      if (pending.length > 0) flush();
      options.onProgress?.({ ...progress });
      await yieldToEventLoop();
    }
  }
  if (pending.length > 0) flush();
  const missing = [...known.keys()].filter((path) => !seen.has(path));
  database.transaction(() => {
    database.removeFiles(missing);
  });
  result.removed = missing.length;
  database.markIndexed(folder);
  options.onProgress?.({ ...progress, current: null });
  return result;
}

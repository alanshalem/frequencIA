import { resolve } from 'node:path';

import type { SampleQuery } from '@frequencia/core';
import { indexFolder, SampleDatabase } from '@frequencia/sample-library';

import type { LibraryState, SampleView } from '../../shared/ipc';
import type { Language } from '../../shared/locale';
import { createMainTranslate, type MainTranslate } from '../i18n';

const SEARCH_LIMIT = 200;

export interface LibraryServiceOptions {
  /** Archivo SQLite (en la carpeta de datos de la app). */
  databasePath: string;
  emit: (state: LibraryState) => void;
  /** Idioma del resultado de la indexación (por defecto español). */
  language?: () => Language;
}

/**
 * Librería de samples de la app: carpetas del usuario, indexación en segundo plano (una
 * carpeta a la vez, cancelable) y búsqueda. El índice es el mismo que lee el servidor MCP.
 */
export class LibraryService {
  readonly #database: SampleDatabase;
  readonly #emit: (state: LibraryState) => void;
  #queue: string[] = [];
  #indexing: { folder: string; scanned: number; controller: AbortController } | null = null;
  readonly #language: () => Language;
  #lastResult: string | null = null;

  constructor(options: LibraryServiceOptions) {
    this.#database = new SampleDatabase(options.databasePath);
    this.#emit = options.emit;
    this.#language = options.language ?? (() => 'es');
  }

  #t(): MainTranslate {
    return createMainTranslate(this.#language());
  }

  get repository(): SampleDatabase {
    return this.#database;
  }

  async state(): Promise<LibraryState> {
    return {
      folders: this.#database.folders(),
      total: await this.#database.count(),
      indexing:
        this.#indexing === null
          ? null
          : { folder: this.#indexing.folder, scanned: this.#indexing.scanned },
      lastResult: this.#lastResult,
    };
  }

  async addFolder(path: string): Promise<LibraryState> {
    const folder = resolve(path);
    this.#database.addFolder(folder);
    this.#enqueue([folder]);
    return this.state();
  }

  async removeFolder(path: string): Promise<LibraryState> {
    this.#queue = this.#queue.filter((folder) => folder !== path);
    if (this.#indexing?.folder === path) this.#indexing.controller.abort();
    this.#database.removeFolder(path);
    await this.#publish();
    return this.state();
  }

  /** Reindexa todas las carpetas (solo lee archivos nuevos o cambiados). */
  reindex(): void {
    this.#enqueue(this.#database.folders().map((folder) => folder.path));
  }

  search(query: SampleQuery): Promise<SampleView[]> {
    return this.#database.search({ ...query, limit: SEARCH_LIMIT });
  }

  stop(): void {
    this.#queue = [];
    this.#indexing?.controller.abort();
  }

  close(): void {
    this.stop();
    this.#database.close();
  }

  #enqueue(folders: string[]): void {
    for (const folder of folders) {
      if (!this.#queue.includes(folder) && this.#indexing?.folder !== folder) {
        this.#queue.push(folder);
      }
    }
    if (this.#indexing === null) void this.#drain();
  }

  async #drain(): Promise<void> {
    for (let folder = this.#queue.shift(); folder !== undefined; folder = this.#queue.shift()) {
      const controller = new AbortController();
      this.#indexing = { folder, scanned: 0, controller };
      await this.#publish();
      try {
        const result = await indexFolder(this.#database, folder, {
          signal: controller.signal,
          onProgress: (progress) => {
            if (this.#indexing !== null) this.#indexing.scanned = progress.scanned;
            void this.#publish();
          },
        });
        this.#lastResult = this.#t()('library.indexResult', {
          folder,
          added: result.added,
          updated: result.updated,
          removed: result.removed,
        });
      } catch (error) {
        if (!controller.signal.aborted) {
          this.#lastResult = this.#t()('library.indexFailed', {
            folder,
            message: (error as Error).message,
          });
        }
      }
      this.#indexing = null;
    }
    await this.#publish();
  }

  async #publish(): Promise<void> {
    this.#emit(await this.state());
  }
}

import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

import type {
  DrumOneShot,
  Sample,
  SampleCategory,
  SampleKind,
  SampleQuery,
  SampleRepository,
} from '@frequencia/core';

const SCHEMA_VERSION = 1;
const DEFAULT_LIMIT = 50;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS folders (
    path TEXT PRIMARY KEY,
    added_at INTEGER NOT NULL,
    indexed_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS samples (
    id INTEGER PRIMARY KEY,
    path TEXT NOT NULL UNIQUE,
    root TEXT NOT NULL REFERENCES folders(path) ON DELETE CASCADE,
    name TEXT NOT NULL,
    tags TEXT NOT NULL,
    bpm REAL,
    key TEXT,
    duration REAL,
    kind TEXT NOT NULL,
    category TEXT,
    drum TEXT,
    size INTEGER NOT NULL,
    mtime INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS samples_root ON samples(root);
  CREATE INDEX IF NOT EXISTS samples_kind_category ON samples(kind, category);
`;

/** Lo que se guarda de cada archivo (el indexador lo arma). */
export interface SampleRecord extends Omit<Sample, 'id'> {
  size: number;
  mtime: number;
}

export interface LibraryFolder {
  path: string;
  sampleCount: number;
  /** null si todavía no se indexó. */
  indexedAt: number | null;
}

interface SampleRow {
  id: number;
  path: string;
  root: string;
  name: string;
  tags: string;
  bpm: number | null;
  key: string | null;
  duration: number | null;
  kind: string;
  category: string | null;
  drum: string | null;
}

function toSample(row: SampleRow): Sample {
  return {
    id: row.id,
    path: row.path,
    root: row.root,
    name: row.name,
    tags: row.tags === '' ? [] : row.tags.split(' '),
    bpm: row.bpm,
    key: row.key,
    durationSec: row.duration,
    kind: row.kind as SampleKind,
    category: row.category as SampleCategory | null,
    drum: row.drum as DrumOneShot | null,
  };
}

/**
 * Índice de samples en SQLite (node:sqlite, incluido en Node 24 / Electron: sin módulos
 * nativos). La app lo escribe; el servidor MCP lo abre en solo lectura (WAL).
 */
export class SampleDatabase implements SampleRepository {
  readonly #db: DatabaseSync;

  constructor(path: string, options: { readOnly?: boolean } = {}) {
    const readOnly = options.readOnly === true;
    this.#db = new DatabaseSync(path, { readOnly });
    this.#db.exec('PRAGMA foreign_keys = ON');
    if (readOnly) return;
    this.#db.exec('PRAGMA journal_mode = WAL');
    const { user_version: version } = this.#db.prepare('PRAGMA user_version').get() as {
      user_version: number;
    };
    if (version < SCHEMA_VERSION) {
      this.#db.exec(SCHEMA);
      this.#db.exec(`PRAGMA user_version = ${String(SCHEMA_VERSION)}`);
    }
  }

  close(): void {
    this.#db.close();
  }

  addFolder(path: string): void {
    this.#db
      .prepare('INSERT OR IGNORE INTO folders (path, added_at) VALUES (?, ?)')
      .run(path, Date.now());
  }

  /** Quita la carpeta y sus samples del índice (los archivos no se tocan). */
  removeFolder(path: string): void {
    this.#db.prepare('DELETE FROM folders WHERE path = ?').run(path);
  }

  folders(): LibraryFolder[] {
    const rows = this.#db
      .prepare(
        `SELECT f.path, f.indexed_at AS indexedAt, COUNT(s.id) AS sampleCount
         FROM folders f LEFT JOIN samples s ON s.root = f.path
         GROUP BY f.path ORDER BY f.path`,
      )
      .all() as unknown as LibraryFolder[];
    return rows.map((row) => ({ ...row }));
  }

  markIndexed(path: string): void {
    this.#db.prepare('UPDATE folders SET indexed_at = ? WHERE path = ?').run(Date.now(), path);
  }

  /** size + mtime de cada archivo ya indexado bajo una carpeta (para indexar solo cambios). */
  fileStamps(root: string): Map<string, { size: number; mtime: number }> {
    const rows = this.#db
      .prepare('SELECT path, size, mtime FROM samples WHERE root = ?')
      .all(root) as unknown as { path: string; size: number; mtime: number }[];
    return new Map(rows.map((row) => [row.path, { size: row.size, mtime: row.mtime }]));
  }

  upsert(record: SampleRecord): void {
    this.#db
      .prepare(
        `INSERT INTO samples (path, root, name, tags, bpm, key, duration, kind, category, drum, size, mtime)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(path) DO UPDATE SET
           root = excluded.root, name = excluded.name, tags = excluded.tags, bpm = excluded.bpm,
           key = excluded.key, duration = excluded.duration, kind = excluded.kind,
           category = excluded.category, drum = excluded.drum, size = excluded.size,
           mtime = excluded.mtime`,
      )
      .run(
        record.path,
        record.root,
        record.name,
        record.tags.join(' '),
        record.bpm,
        record.key,
        record.durationSec,
        record.kind,
        record.category,
        record.drum,
        record.size,
        record.mtime,
      );
  }

  removeFiles(paths: readonly string[]): void {
    const statement = this.#db.prepare('DELETE FROM samples WHERE path = ?');
    for (const path of paths) statement.run(path);
  }

  /** Agrupa escrituras en una transacción (indexar miles de archivos de a uno es lento). */
  transaction(work: () => void): void {
    this.#db.exec('BEGIN');
    try {
      work();
      this.#db.exec('COMMIT');
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  search(query: SampleQuery): Promise<Sample[]> {
    const where: string[] = [];
    const values: SQLInputValue[] = [];
    for (const word of (query.text ?? '').toLowerCase().split(/\s+/).filter(Boolean)) {
      where.push("(lower(name) || ' ' || tags) LIKE ? ESCAPE '\\'");
      values.push(`%${word.replace(/[\\%_]/g, (char) => `\\${char}`)}%`);
    }
    const equal: [string, string | undefined][] = [
      ['kind', query.kind],
      ['category', query.category],
      ['drum', query.drum],
    ];
    for (const [column, value] of equal) {
      if (value === undefined) continue;
      where.push(`${column} = ?`);
      values.push(value);
    }
    if (query.key !== undefined) {
      where.push('lower(key) = ?');
      values.push(query.key.toLowerCase());
    }
    if (query.bpmMin !== undefined) {
      where.push('bpm >= ?');
      values.push(query.bpmMin);
    }
    if (query.bpmMax !== undefined) {
      where.push('bpm <= ?');
      values.push(query.bpmMax);
    }
    const sql = `SELECT * FROM samples ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY name COLLATE NOCASE, id LIMIT ?`;
    const rows = this.#db.prepare(sql).all(...values, query.limit ?? DEFAULT_LIMIT);
    return Promise.resolve((rows as unknown as SampleRow[]).map(toSample));
  }

  /** Todos los samples (para Quick Loop, que sortea entre los candidatos). */
  all(): Sample[] {
    const rows = this.#db.prepare('SELECT * FROM samples ORDER BY id').all();
    return (rows as unknown as SampleRow[]).map(toSample);
  }

  get(id: number): Promise<Sample | null> {
    const row = this.#db.prepare('SELECT * FROM samples WHERE id = ?').get(id);
    return Promise.resolve(row === undefined ? null : toSample(row as unknown as SampleRow));
  }

  count(): Promise<number> {
    const row = this.#db.prepare('SELECT COUNT(*) AS n FROM samples').get() as { n: number };
    return Promise.resolve(row.n);
  }
}

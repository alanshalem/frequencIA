import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { MixReport } from '../domain/report.js';
import { renderMixReportMarkdown } from '../domain/report-markdown.js';
import type { ReportStore, SavedReport } from '../domain/report-store.js';

const REPORT_FILE = /^(.+)\.json$/;

function isNotFound(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

function isReport(value: unknown): value is MixReport {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<MixReport>;
  return (
    typeof candidate.generatedAt === 'string' &&
    Array.isArray(candidate.findings) &&
    (candidate.setName === null || typeof candidate.setName === 'string')
  );
}

/** Un par `<marca de tiempo>.json` + `.md` por informe, en una carpeta de la m√°quina del usuario. */
export class FileReportStore implements ReportStore {
  readonly #dir: string;

  constructor(dir: string) {
    this.#dir = dir;
  }

  async save(report: MixReport): Promise<SavedReport> {
    await mkdir(this.#dir, { recursive: true });
    const base = report.generatedAt.replace(/[^0-9A-Za-z]/g, '-');
    const json = `${JSON.stringify(report, null, 2)}\n`;
    for (let attempt = 0; ; attempt += 1) {
      const id = attempt === 0 ? base : `${base}-${String(attempt)}`;
      const jsonPath = join(this.#dir, `${id}.json`);
      try {
        // 'wx': nunca pisa un informe que ya existe.
        await writeFile(jsonPath, json, { flag: 'wx' });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue;
        throw error;
      }
      const markdownPath = join(this.#dir, `${id}.md`);
      await writeFile(markdownPath, renderMixReportMarkdown(report));
      return { id, jsonPath, markdownPath };
    }
  }

  async latest(setName: string | null): Promise<MixReport | null> {
    let names: string[];
    try {
      names = await readdir(this.#dir);
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
    // Se ordena por id (sin extensiÛn): "ÖZ-1" va despuÈs de "ÖZ", pero ".json" irÌa antes.
    const candidates = names
      .flatMap((name) => REPORT_FILE.exec(name)?.[1] ?? [])
      .sort()
      .reverse();
    for (const id of candidates) {
      try {
        const parsed: unknown = JSON.parse(await readFile(join(this.#dir, `${id}.json`), 'utf8'));
        if (isReport(parsed) && parsed.setName === setName) return parsed;
      } catch {
        // Archivo roto o ajeno: se ignora.
      }
    }
    return null;
  }
}

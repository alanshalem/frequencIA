import type { MixReport } from './report.js';

export interface SavedReport {
  /** Nombre base de los archivos (la marca de tiempo). */
  id: string;
  jsonPath: string;
  markdownPath: string;
}

/** Puerto de persistencia de informes: JSON (para comparar) + Markdown (para leer). */
export interface ReportStore {
  save(report: MixReport): Promise<SavedReport>;
  /** El informe guardado más reciente de ese set (`null` = sin nombre), o null si no hay. */
  latest(setName: string | null): Promise<MixReport | null>;
}

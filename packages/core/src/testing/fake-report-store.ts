import type { MixReport } from '../domain/report.js';
import type { ReportStore, SavedReport } from '../domain/report-store.js';

/** Store en memoria: recuerda lo guardado y puede fallar al guardar o leer. */
export class FakeReportStore implements ReportStore {
  readonly saved: MixReport[] = [];
  failSave: Error | undefined;
  failLatest: Error | undefined;

  constructor(initial: readonly MixReport[] = []) {
    this.saved.push(...initial);
  }

  save(report: MixReport): Promise<SavedReport> {
    if (this.failSave !== undefined) return Promise.reject(this.failSave);
    this.saved.push(report);
    const id = `report-${String(this.saved.length)}`;
    return Promise.resolve({
      id,
      jsonPath: `/reports/${id}.json`,
      markdownPath: `/reports/${id}.md`,
    });
  }

  latest(setName: string | null): Promise<MixReport | null> {
    if (this.failLatest !== undefined) return Promise.reject(this.failLatest);
    const match = this.saved.filter((report) => report.setName === setName).at(-1);
    return Promise.resolve(match ?? null);
  }
}

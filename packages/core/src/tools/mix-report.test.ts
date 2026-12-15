import { describe, expect, it } from 'vitest';

import { AudioAnalysisError } from '../domain/audio.js';
import type { MixReport } from '../domain/report.js';
import { FakeAudioAnalyzer, sampleAnalysis, sampleNullTest } from '../testing/fake-audio.js';
import { FakeAbletonGateway } from '../testing/fake-gateway.js';
import { FakeReportStore } from '../testing/fake-report-store.js';
import { AUDIO_TOOLS, COMPACT_EXCLUDED, createProducerRegistry } from './index.js';
import type { ToolContext, ToolOutcome } from './tool.js';

const registry = createProducerRegistry();
const STEM = 'C:/Exports/stem.wav';

interface Setup {
  gateway?: FakeAbletonGateway;
  audio?: FakeAudioAnalyzer;
  reports?: FakeReportStore;
}

async function run(input: unknown, setup: Setup = {}): Promise<ToolOutcome> {
  const context: ToolContext = {
    gateway: setup.gateway ?? new FakeAbletonGateway({ tracks: [{ name: 'Drums' }] }),
    newSeed: () => 1,
    ...(setup.audio === undefined ? {} : { audio: setup.audio }),
    ...(setup.reports === undefined ? {} : { reports: setup.reports }),
  };
  const tool = registry.get('mix_report');
  if (tool === undefined) throw new Error('mix_report is not registered');
  return tool.execute(context, input);
}

function output(outcome: ToolOutcome): {
  report: MixReport;
  saved: { json: string; markdown: string } | null;
} {
  if (!outcome.ok) throw new Error(`expected ok, got ${outcome.error.code}`);
  return outcome.output as ReturnType<typeof output>;
}

describe('mix_report registration', () => {
  it('is registered, read-only, out of the compact set, and not an audio-only tool', () => {
    expect(registry.get('mix_report')).toMatchObject({ destructive: false, mutates: false });
    expect(COMPACT_EXCLUDED.has('mix_report')).toBe(true);
    expect(createProducerRegistry({ compact: true }).get('mix_report')).toBeUndefined();
    expect(AUDIO_TOOLS.has('mix_report')).toBe(false);
    expect(createProducerRegistry({ audio: false }).get('mix_report')).toBeDefined();
  });
});

describe('mix_report', () => {
  it('audits the session alone when there are no files and no analyzer', async () => {
    const gateway = new FakeAbletonGateway({ tracks: [{ name: 'Drums' }] });
    gateway.audit = undefined;
    const reports = new FakeReportStore();
    const result = output(await run({ set_name: 'Song' }, { gateway, reports }));
    expect(gateway.calls).toContain('getSessionAudit');
    expect(result.report).toMatchObject({
      setName: 'Song',
      sources: { audit: true, files: [] },
    });
    expect(result.saved).toEqual({
      json: '/reports/report-1.json',
      markdown: '/reports/report-1.md',
    });
    expect(reports.saved).toHaveLength(1);
  });

  it('analyses files alone when Live is not connected', async () => {
    const gateway = new FakeAbletonGateway();
    gateway.failNext('getSessionAudit', 'CONNECTION', 'Live is not running');
    const audio = new FakeAudioAnalyzer(
      sampleAnalysis({ metrics: { ...sampleAnalysis().metrics, clipped_samples: 3 } }),
    );
    const result = output(await run({ files: [STEM] }, { gateway, audio }));
    expect(audio.batchRequests).toEqual([{ filePaths: [STEM] }]);
    expect(result.report.sources).toEqual({ audit: false, files: [STEM] });
    expect(result.report.findings.map((finding) => finding.area)).toContain('clipping');
    expect(result.report.notes.join('\n')).toContain('Live is not running');
  });

  it('combines the audit and the files and passes the target to the rules', async () => {
    const audio = new FakeAudioAnalyzer(sampleAnalysis());
    const result = output(
      await run({ files: [STEM], target: { preset: 'apple', max_true_peak: -2 } }, { audio }),
    );
    expect(result.report.target).toMatchObject({ lufs: -16, maxTruePeak: -2 });
    // -14.1 LUFS vs -16 ± 1: out of range; true peak -1.5 vs -2: over.
    expect(result.report.findings.map((finding) => finding.area).sort()).toEqual([
      'clipping',
      'loudness',
    ]);
  });

  it('accepts custom target values and delivery format', async () => {
    const audio = new FakeAudioAnalyzer(sampleAnalysis());
    const result = output(
      await run(
        {
          files: [STEM],
          target: { lufs: -9, lufs_tolerance: 1, sample_rate: 48000, bit_depth: 16 },
        },
        { audio },
      ),
    );
    expect(result.report.target).toEqual({
      lufs: -9,
      lufsTolerance: 1,
      sampleRate: 48000,
      bitDepth: 16,
    });
    expect(result.report.findings.map((finding) => finding.id).sort()).toEqual([
      `format:bit-depth:${STEM}`,
      `format:sample-rate:${STEM}`,
      `loudness:integrated:${STEM}`,
    ]);
  });

  it('reports per-file analyzer errors as notes and keeps the good files', async () => {
    const good = sampleAnalysis();
    const audio = new FakeAudioAnalyzer(good, {
      batch: (file) =>
        file.endsWith('bad.wav')
          ? { ok: false, file, error: { code: 'BAD_INPUT', message: 'cannot read' } }
          : { ...good, ok: true, file },
    });
    const result = output(await run({ files: [STEM, 'C:/Exports/bad.wav'] }, { audio }));
    expect(result.report.sources.files).toEqual([STEM]);
    expect(result.report.notes.join('\n')).toMatch(/bad\.wav.*BAD_INPUT.*cannot read/);
  });

  it('runs a null test of files[0] against the reference', async () => {
    const audio = new FakeAudioAnalyzer(sampleAnalysis(), {
      nullTest: sampleNullTest({ residual_dbfs: -80 }),
    });
    const result = output(await run({ files: [STEM], reference: 'C:/Exports/ref.wav' }, { audio }));
    expect(audio.nullTestRequests).toEqual([{ filePathA: STEM, filePathB: 'C:/Exports/ref.wav' }]);
    expect(result.report.nullTests).toHaveLength(1);
  });

  it('turns a failing null test into a note', async () => {
    const audio = new FakeAudioAnalyzer(sampleAnalysis(), {
      nullTest: new AudioAnalysisError('BAD_INPUT', 'no such file'),
    });
    const result = output(await run({ files: [STEM], reference: 'C:/ref.wav' }, { audio }));
    expect(result.report.nullTests).toEqual([]);
    expect(result.report.notes.join('\n')).toContain('no such file');
  });

  it('keeps the audit when the analyzer is not available', async () => {
    const audio = new FakeAudioAnalyzer(
      new AudioAnalysisError('ANALYZER_UNAVAILABLE', 'install uv'),
    );
    const result = output(await run({ files: [STEM] }, { audio }));
    expect(result.report.sources).toEqual({ audit: true, files: [] });
    expect(result.report.notes.join('\n')).toContain('install uv');
  });

  it('diffs against the previous report of the same set and saves the new one', async () => {
    const reports = new FakeReportStore();
    const bad = new FakeAudioAnalyzer(
      sampleAnalysis({ metrics: { ...sampleAnalysis().metrics, clipped_samples: 5 } }),
    );
    await run({ files: [STEM], set_name: 'Song' }, { audio: bad, reports });
    const good = new FakeAudioAnalyzer(sampleAnalysis());
    const result = output(await run({ files: [STEM], set_name: 'Song' }, { audio: good, reports }));
    expect(result.report.changes?.resolved.map((finding) => finding.area)).toEqual(['clipping']);
    expect(reports.saved).toHaveLength(2);
    const other = output(await run({ files: [STEM], set_name: 'Other' }, { audio: good, reports }));
    expect(other.report.changes).toBeUndefined();
  });

  it('still reports when the store fails, with a note', async () => {
    const reports = new FakeReportStore();
    reports.failSave = new Error('disk full');
    reports.failLatest = new Error('unreadable');
    const result = output(await run({}, { reports }));
    expect(result.saved).toBeNull();
    expect(result.report.sources.audit).toBe(true);
    const notes = result.report.notes.join('\n');
    expect(notes).toContain('disk full');
    expect(notes).toContain('unreadable');
  });

  it('works without a store, saying nothing was saved', async () => {
    const result = output(await run({}));
    expect(result.saved).toBeNull();
    expect(result.report.notes.join('\n')).toContain('not saved');
  });

  it('returns a structured error when neither Live nor files are available', async () => {
    const gateway = new FakeAbletonGateway();
    gateway.failNext('getSessionAudit', 'CONNECTION', 'Live is not running');
    const reports = new FakeReportStore();
    const outcome = await run({}, { gateway, reports });
    expect(outcome).toMatchObject({ ok: false, error: { code: 'MIX_REPORT_UNAVAILABLE' } });
    expect((outcome as { error: { message: string } }).error.message).toContain(
      'Live is not running',
    );
    expect(reports.saved).toEqual([]);
  });

  it('returns the same error when files were given but the analyzer is missing', async () => {
    const gateway = new FakeAbletonGateway();
    gateway.failNext('getSessionAudit', 'CONNECTION', 'Live is not running');
    const outcome = await run({ files: [STEM] }, { gateway });
    expect(outcome).toMatchObject({ ok: false, error: { code: 'MIX_REPORT_UNAVAILABLE' } });
    expect((outcome as { error: { message: string } }).error.message).toContain('analyzer');
  });

  it.each([
    ['a relative file', { files: ['exports/a.wav'] }],
    ['a relative reference', { files: [STEM], reference: 'ref.wav' }],
    ['a reference without files', { reference: 'C:/ref.wav' }],
    ['an unknown preset', { target: { preset: 'vinyl' } }],
    ['too many files', { files: Array.from({ length: 33 }, (_, i) => `C:/s${String(i)}.wav`) }],
  ])('rejects %s with INVALID_INPUT, calling nothing', async (_name, input) => {
    const audio = new FakeAudioAnalyzer(sampleAnalysis());
    const gateway = new FakeAbletonGateway();
    const outcome = await run(input, { audio, gateway });
    expect(outcome).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    expect(audio.batchRequests).toEqual([]);
    expect(gateway.calls).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';

import { AudioAnalysisError } from '../domain/audio.js';
import { FakeAbletonGateway } from '../testing/fake-gateway.js';
import { FakeAudioAnalyzer, sampleAnalysis } from '../testing/fake-audio.js';
import { COMPACT_EXCLUDED, createProducerRegistry } from './index.js';
import type { ToolContext, ToolOutcome } from './tool.js';

const registry = createProducerRegistry();
const EXPORT = 'C:/Exports/mix.wav';

async function run(
  input: unknown,
  audio?: FakeAudioAnalyzer,
): Promise<{ outcome: ToolOutcome; audio?: FakeAudioAnalyzer }> {
  const context: ToolContext = {
    gateway: new FakeAbletonGateway(),
    newSeed: () => 1,
    ...(audio === undefined ? {} : { audio }),
  };
  const tool = registry.get('analyze_mix');
  if (tool === undefined) throw new Error('analyze_mix is not registered');
  const outcome = await tool.execute(context, input);
  return { outcome, ...(audio === undefined ? {} : { audio }) };
}

describe('analyze_mix', () => {
  it('is registered, read-only, and says Live cannot render audio', () => {
    const tool = registry.get('analyze_mix');
    expect(tool).toMatchObject({ destructive: false, mutates: false });
    expect(tool?.description).toContain("Live's API cannot render audio");
    expect(tool?.description).toContain('exported from Live');
  });

  it('passes the request to the port and returns metrics, checks and warnings', async () => {
    const analysis = sampleAnalysis({
      checks: [{ name: 'target_lufs', passed: true, actual: -14.1, expected: -14, tolerance: 0.5 }],
    });
    const fake = new FakeAudioAnalyzer(analysis);
    const { outcome } = await run(
      { file_path: EXPORT, target_lufs: -14, lufs_tolerance: 0.5, max_true_peak: -1 },
      fake,
    );
    expect(fake.requests).toEqual([
      { filePath: EXPORT, targetLufs: -14, lufsTolerance: 0.5, maxTruePeak: -1 },
    ]);
    expect(outcome).toEqual({ ok: true, output: { ...analysis, warnings: [] } });
  });

  it('sends only the options the model gave', async () => {
    const fake = new FakeAudioAnalyzer(sampleAnalysis());
    await run({ file_path: EXPORT }, fake);
    expect(fake.requests).toEqual([{ filePath: EXPORT }]);
  });

  it('turns metric problems into warnings', async () => {
    const base = sampleAnalysis();
    const analysis = sampleAnalysis({
      metrics: {
        ...base.metrics,
        clipped_samples: 42,
        true_peak_dbtp: 0.4,
        dc_offset: 0.05,
        stereo_correlation: -0.3,
        band_energy: { sub: 0, low: 0.95, mid: 0.05, high_mid: 0, high: 0 },
      },
    });
    const { outcome } = await run({ file_path: EXPORT }, new FakeAudioAnalyzer(analysis));
    expect(outcome.ok).toBe(true);
    const warnings = (outcome as { output: { warnings: string[] } }).output.warnings;
    expect(warnings).toHaveLength(5);
    expect(warnings.join('\n')).toMatch(/42 clipped samples/);
    expect(warnings.join('\n')).toMatch(/true peak 0.4 dBTP/);
    expect(warnings.join('\n')).toMatch(/DC offset/);
    expect(warnings.join('\n')).toMatch(/negative stereo correlation/);
    expect(warnings.join('\n')).toMatch(/low holds 95%/);
  });

  it('does not warn about unmeasurable (null) metrics', async () => {
    const base = sampleAnalysis();
    const analysis = sampleAnalysis({
      metrics: {
        ...base.metrics,
        true_peak_dbtp: null,
        dc_offset: null,
        stereo_correlation: null,
        band_energy: { sub: null, low: null, mid: null, high_mid: null, high: null },
      },
    });
    const { outcome } = await run({ file_path: EXPORT }, new FakeAudioAnalyzer(analysis));
    expect(outcome).toMatchObject({ ok: true, output: { warnings: [] } });
  });

  it('reports a failed check in the output instead of failing the tool', async () => {
    const analysis = sampleAnalysis({
      passed: false,
      failed_checks: ['target_lufs'],
      checks: [{ name: 'target_lufs', passed: false, actual: -9, expected: -14, tolerance: 0.5 }],
    });
    const { outcome } = await run(
      { file_path: EXPORT, target_lufs: -14 },
      new FakeAudioAnalyzer(analysis),
    );
    expect(outcome).toMatchObject({
      ok: true,
      output: { passed: false, failed_checks: ['target_lufs'] },
    });
  });

  it.each([
    ['a missing path', {}],
    ['an empty path', { file_path: '' }],
    ['a target above 0 LUFS', { file_path: EXPORT, target_lufs: 3 }],
  ])('returns a structured error for %s, without calling the port', async (_name, input) => {
    const fake = new FakeAudioAnalyzer(sampleAnalysis());
    const { outcome } = await run(input, fake);
    expect(outcome).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    expect(fake.requests).toEqual([]);
  });

  it('asks for an absolute path', async () => {
    const fake = new FakeAudioAnalyzer(sampleAnalysis());
    const { outcome } = await run({ file_path: 'exports/mix.wav' }, fake);
    expect(outcome).toEqual({
      ok: false,
      error: {
        code: 'INVALID_INPUT',
        message: 'file_path must be an absolute path to the exported audio file',
      },
    });
    expect(fake.requests).toEqual([]);
  });

  it.each(['/home/me/mix.wav', 'C:\\Exports\\mix.wav', '\\\\nas\\share\\mix.wav'])(
    'accepts the absolute path %s',
    async (path) => {
      const { outcome } = await run({ file_path: path }, new FakeAudioAnalyzer(sampleAnalysis()));
      expect(outcome.ok).toBe(true);
    },
  );

  it('keeps the analyzer error code so the model can react', async () => {
    const fake = new FakeAudioAnalyzer(
      new AudioAnalysisError('BAD_INPUT', 'file not found: C:/Exports/mix.wav'),
    );
    const { outcome } = await run({ file_path: EXPORT }, fake);
    expect(outcome).toEqual({
      ok: false,
      error: { code: 'BAD_INPUT', message: 'file not found: C:/Exports/mix.wav' },
    });
  });

  it('never throws on an unexpected analyzer failure', async () => {
    const { outcome } = await run({ file_path: EXPORT }, new FakeAudioAnalyzer(new Error('boom')));
    expect(outcome).toEqual({ ok: false, error: { code: 'INTERNAL', message: 'boom' } });
  });

  it('explains when no analyzer is configured', async () => {
    const { outcome } = await run({ file_path: EXPORT });
    expect(outcome).toMatchObject({ ok: false, error: { code: 'AUDIO_ANALYSIS_UNAVAILABLE' } });
  });
});

describe('analyze_mix in the registry', () => {
  it('is part of the full set, and can be left out when there is no analyzer', () => {
    const names = (options?: Parameters<typeof createProducerRegistry>[0]): string[] =>
      createProducerRegistry(options)
        .list()
        .map((tool) => tool.name);
    expect(names()).toContain('analyze_mix');
    expect(names({ audio: false })).not.toContain('analyze_mix');
    expect(names({ audio: false })).toHaveLength(names().length - 1);
  });

  it('stays out of the compact set', () => {
    expect(COMPACT_EXCLUDED.has('analyze_mix')).toBe(true);
    expect(
      createProducerRegistry({ compact: true })
        .list()
        .map((tool) => tool.name),
    ).not.toContain('analyze_mix');
  });
});

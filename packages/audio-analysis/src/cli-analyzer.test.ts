import { AudioAnalysisError } from '@frequencia/core';
import { sampleAnalysis } from '@frequencia/core/testing';
import { describe, expect, it } from 'vitest';

import {
  batchArguments,
  CliAudioAnalyzer,
  cliArguments,
  nullTestArguments,
} from './cli-analyzer.js';
import type { ProcessResult, ProcessRunner } from './process-runner.js';

interface Call {
  command: string;
  args: readonly string[];
  timeoutMs: number;
}

function fakeRunner(outcome: Partial<ProcessResult> | Error): {
  runner: ProcessRunner;
  calls: Call[];
} {
  const calls: Call[] = [];
  const runner: ProcessRunner = (command, args, options) => {
    calls.push({ command, args, timeoutMs: options.timeoutMs });
    if (outcome instanceof Error) return Promise.reject(outcome);
    return Promise.resolve({ exitCode: 0, stdout: '', stderr: '', timedOut: false, ...outcome });
  };
  return { runner, calls };
}

const analysis = sampleAnalysis();
const report = (extra: object = {}): string =>
  JSON.stringify({ ok: true, file: 'x', ...analysis, ...extra });

async function failure(promise: Promise<unknown>): Promise<AudioAnalysisError> {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(AudioAnalysisError);
  return error as AudioAnalysisError;
}

describe('CliAudioAnalyzer', () => {
  it('runs the CLI through uv with the request options and returns the parsed report', async () => {
    const { runner, calls } = fakeRunner({ stdout: report() });
    const analyzer = new CliAudioAnalyzer({ projectDir: '/repo/audio-analysis', runner });
    const result = await analyzer.analyze({
      filePath: 'C:/Exports/mix.wav',
      targetLufs: -14,
      lufsTolerance: 0.5,
      maxTruePeak: -1,
    });
    expect(result).toEqual(analysis);
    expect(calls).toEqual([
      {
        command: 'uv',
        args: [
          'run',
          '--quiet',
          '--project',
          '/repo/audio-analysis',
          'analyze',
          'C:/Exports/mix.wav',
          '--json',
          '--target-lufs',
          '-14',
          '--lufs-tolerance',
          '0.5',
          '--max-true-peak',
          '-1',
        ],
        timeoutMs: 120_000,
      },
    ]);
  });

  it('omits the options that were not requested', () => {
    expect(cliArguments('/p', { filePath: '/a.wav' })).toEqual([
      'run',
      '--quiet',
      '--project',
      '/p',
      'analyze',
      '/a.wav',
      '--json',
    ]);
  });

  it('uses the configured uv executable and timeout', async () => {
    const { runner, calls } = fakeRunner({ stdout: report() });
    await new CliAudioAnalyzer({
      uv: '/opt/uv',
      timeoutMs: 5000,
      runner,
      projectDir: '/p',
    }).analyze({
      filePath: '/a.wav',
    });
    expect(calls[0]).toMatchObject({ command: '/opt/uv', timeoutMs: 5000 });
  });

  it('treats exit 1 (a check failed) as a result, not an error', async () => {
    const failed = {
      passed: false,
      failed_checks: ['target_lufs'],
      checks: [{ name: 'target_lufs', passed: false, actual: -9, expected: -14, tolerance: 0.5 }],
    };
    const { runner } = fakeRunner({ exitCode: 1, stdout: report(failed), stderr: 'failed checks' });
    const result = await new CliAudioAnalyzer({ runner, projectDir: '/p' }).analyze({
      filePath: '/a.wav',
      targetLufs: -14,
    });
    expect(result).toMatchObject(failed);
  });

  it('keeps null metrics (silence) as null', async () => {
    const silent = sampleAnalysis({
      metrics: { ...analysis.metrics, integrated_lufs: null, bpm: null, key: null },
    });
    const { runner } = fakeRunner({ stdout: JSON.stringify({ ok: true, ...silent }) });
    const result = await new CliAudioAnalyzer({ runner, projectDir: '/p' }).analyze({
      filePath: '/a.wav',
    });
    expect(result.metrics).toMatchObject({ integrated_lufs: null, bpm: null, key: null });
  });

  it('maps exit 2 to BAD_INPUT with the CLI message', async () => {
    const stdout = JSON.stringify({
      ok: false,
      error: { code: 'BAD_INPUT', message: 'file not found: /a.wav' },
    });
    const { runner } = fakeRunner({ exitCode: 2, stdout, stderr: 'error: file not found' });
    const error = await failure(
      new CliAudioAnalyzer({ runner, projectDir: '/p' }).analyze({ filePath: '/a.wav' }),
    );
    expect(error).toMatchObject({ code: 'BAD_INPUT', message: 'file not found: /a.wav' });
  });

  it('maps a missing uv to ANALYZER_UNAVAILABLE', async () => {
    const { runner } = fakeRunner(Object.assign(new Error('spawn uv ENOENT'), { code: 'ENOENT' }));
    const error = await failure(
      new CliAudioAnalyzer({ runner, projectDir: '/p' }).analyze({ filePath: '/a.wav' }),
    );
    expect(error.code).toBe('ANALYZER_UNAVAILABLE');
    expect(error.message).toContain('install uv');
  });

  it('maps other launch errors, crashes and timeouts to ANALYSIS_FAILED', async () => {
    const analyzer = (outcome: Partial<ProcessResult> | Error) =>
      new CliAudioAnalyzer({
        runner: fakeRunner(outcome).runner,
        projectDir: '/p',
        timeoutMs: 3000,
      });
    const launch = await failure(analyzer(new Error('EACCES')).analyze({ filePath: '/a.wav' }));
    expect(launch).toMatchObject({ code: 'ANALYSIS_FAILED' });
    expect(launch.message).toContain('EACCES');
    const crash = await failure(
      analyzer({ exitCode: 3, stderr: 'Traceback: boom' }).analyze({ filePath: '/a.wav' }),
    );
    expect(crash).toMatchObject({ code: 'ANALYSIS_FAILED' });
    expect(crash.message).toContain('exit 3');
    expect(crash.message).toContain('boom');
    const timeout = await failure(
      analyzer({ exitCode: null, timedOut: true }).analyze({ filePath: '/a.wav' }),
    );
    expect(timeout.message).toContain('3 s');
  });

  it('rejects output that is not a valid report', async () => {
    for (const stdout of ['', 'not json', JSON.stringify({ ok: true })]) {
      const { runner } = fakeRunner({ stdout });
      const error = await failure(
        new CliAudioAnalyzer({ runner, projectDir: '/p' }).analyze({ filePath: '/a.wav' }),
      );
      expect(error).toMatchObject({
        code: 'ANALYSIS_FAILED',
        message: 'the analyzer returned an unexpected output',
      });
    }
  });
});

const formatFields = {
  bit_depth: 24,
  subtype: 'PCM_24',
  codec: 'pcm',
};
const qcMetrics = { ...analysis.metrics, mono_compatibility: 0.4, lr_balance_db: -1.2 };
const qcReport = (file: string) => ({
  ok: true,
  file,
  ...analysis,
  ...formatFields,
  metrics: qcMetrics,
});

describe('CliAudioAnalyzer.analyze with the S3 fields', () => {
  it('returns the QC fields (mono compatibility, L/R balance, format) next to the old ones', async () => {
    const stdout = JSON.stringify(qcReport('/a.wav'));
    const { runner } = fakeRunner({ stdout });
    const result = await new CliAudioAnalyzer({ runner, projectDir: '/p' }).analyze({
      filePath: '/a.wav',
    });
    expect(result).toEqual({ ...analysis, ...formatFields, metrics: qcMetrics });
  });
});

describe('batchArguments / nullTestArguments', () => {
  it('builds the analyze-batch command', () => {
    expect(batchArguments('/p', ['/a.wav', '/b.wav'])).toEqual([
      'run',
      '--quiet',
      '--project',
      '/p',
      'analyze-batch',
      '/a.wav',
      '/b.wav',
      '--json',
    ]);
  });

  it('builds the null-test command with an optional offset', () => {
    expect(nullTestArguments('/p', { filePathA: '/a.wav', filePathB: '/b.wav' })).toEqual([
      'run',
      '--quiet',
      '--project',
      '/p',
      'null-test',
      '/a.wav',
      '/b.wav',
      '--json',
    ]);
    expect(
      nullTestArguments('/p', { filePathA: '/a.wav', filePathB: '/b.wav', offsetSamples: -12 }),
    ).toEqual([
      'run',
      '--quiet',
      '--project',
      '/p',
      'null-test',
      '/a.wav',
      '/b.wav',
      '--json',
      '--offset-samples',
      '-12',
    ]);
  });
});

describe('CliAudioAnalyzer.analyzeBatch', () => {
  const bad = {
    ok: false,
    file: '/missing.wav',
    error: { code: 'BAD_INPUT', message: 'file not found: /missing.wav' },
  };

  it('returns one result per file, including per-file errors', async () => {
    const stdout = JSON.stringify({ ok: true, results: [qcReport('/a.wav'), bad] });
    const { runner, calls } = fakeRunner({ stdout });
    const results = await new CliAudioAnalyzer({ runner, projectDir: '/p' }).analyzeBatch({
      filePaths: ['/a.wav', '/missing.wav'],
    });
    expect(calls[0]?.args).toEqual(batchArguments('/p', ['/a.wav', '/missing.wav']));
    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({
      ok: true,
      file: '/a.wav',
      bit_depth: 24,
      subtype: 'PCM_24',
      codec: 'pcm',
      metrics: { mono_compatibility: 0.4, lr_balance_db: -1.2 },
    });
    expect(results[1]).toEqual(bad);
  });

  it('keeps null QC metrics as null', async () => {
    const silent = {
      ...qcReport('/s.wav'),
      metrics: { ...qcMetrics, mono_compatibility: null, lr_balance_db: null },
    };
    const { runner } = fakeRunner({ stdout: JSON.stringify({ ok: true, results: [silent] }) });
    const [first] = await new CliAudioAnalyzer({ runner, projectDir: '/p' }).analyzeBatch({
      filePaths: ['/s.wav'],
    });
    expect(first).toMatchObject({ metrics: { mono_compatibility: null, lr_balance_db: null } });
  });

  it('maps exit 2 (every file bad) to BAD_INPUT', async () => {
    const stdout = JSON.stringify({
      ok: false,
      error: { code: 'BAD_INPUT', message: 'no input file could be analyzed' },
      results: [bad],
    });
    const { runner } = fakeRunner({ exitCode: 2, stdout });
    const error = await failure(
      new CliAudioAnalyzer({ runner, projectDir: '/p' }).analyzeBatch({ filePaths: ['/m.wav'] }),
    );
    expect(error).toMatchObject({ code: 'BAD_INPUT', message: 'no input file could be analyzed' });
  });

  it('maps unexpected output, a missing uv and timeouts', async () => {
    const unexpected = await failure(
      new CliAudioAnalyzer({
        runner: fakeRunner({ stdout: '{"ok":true}' }).runner,
        projectDir: '/p',
      }).analyzeBatch({ filePaths: ['/a.wav'] }),
    );
    expect(unexpected).toMatchObject({ code: 'ANALYSIS_FAILED' });
    const missing = fakeRunner(Object.assign(new Error('x'), { code: 'ENOENT' })).runner;
    expect(
      await failure(
        new CliAudioAnalyzer({ runner: missing, projectDir: '/p' }).analyzeBatch({
          filePaths: ['/a'],
        }),
      ),
    ).toMatchObject({ code: 'ANALYZER_UNAVAILABLE' });
    const slow = fakeRunner({ exitCode: null, timedOut: true }).runner;
    expect(
      await failure(
        new CliAudioAnalyzer({ runner: slow, projectDir: '/p' }).analyzeBatch({
          filePaths: ['/a'],
        }),
      ),
    ).toMatchObject({ code: 'ANALYSIS_FAILED' });
  });

  it('rejects an empty file list without running anything', async () => {
    const { runner, calls } = fakeRunner({});
    const error = await failure(
      new CliAudioAnalyzer({ runner, projectDir: '/p' }).analyzeBatch({ filePaths: [] }),
    );
    expect(error.code).toBe('BAD_INPUT');
    expect(calls).toHaveLength(0);
  });
});

describe('CliAudioAnalyzer.nullTest', () => {
  const nullReport = {
    ok: true,
    file_a: '/a.wav',
    file_b: '/b.wav',
    offset_samples: 0,
    sample_rate_a: 44100,
    sample_rate_b: 44100,
    sample_rate_differs: false,
    length_a_samples: 100,
    length_b_samples: 90,
    length_differs: true,
    channels_differ: false,
    compared_samples: 90,
    gain_db: 0.5,
    residual_dbfs: -130.2,
    residual_peak_dbfs: -120,
  };

  it('returns the parsed residual report', async () => {
    const { runner, calls } = fakeRunner({ stdout: JSON.stringify(nullReport) });
    const result = await new CliAudioAnalyzer({ runner, projectDir: '/p' }).nullTest({
      filePathA: '/a.wav',
      filePathB: '/b.wav',
      offsetSamples: 5,
    });
    expect(result).toEqual(nullReport);
    expect(calls[0]?.args).toEqual(
      nullTestArguments('/p', { filePathA: '/a.wav', filePathB: '/b.wav', offsetSamples: 5 }),
    );
  });

  it('keeps a null residual (different sample rates)', async () => {
    const stdout = JSON.stringify({
      ...nullReport,
      sample_rate_differs: true,
      gain_db: null,
      residual_dbfs: null,
      residual_peak_dbfs: null,
    });
    const result = await new CliAudioAnalyzer({
      runner: fakeRunner({ stdout }).runner,
      projectDir: '/p',
    }).nullTest({ filePathA: '/a.wav', filePathB: '/b.wav' });
    expect(result).toMatchObject({ sample_rate_differs: true, residual_dbfs: null });
  });

  it('maps exit 2 to BAD_INPUT and rejects malformed output', async () => {
    const stdout = JSON.stringify({
      ok: false,
      error: { code: 'BAD_INPUT', message: 'file not found: /b.wav' },
    });
    const bad = await failure(
      new CliAudioAnalyzer({
        runner: fakeRunner({ exitCode: 2, stdout }).runner,
        projectDir: '/p',
      }).nullTest({ filePathA: '/a.wav', filePathB: '/b.wav' }),
    );
    expect(bad).toMatchObject({ code: 'BAD_INPUT', message: 'file not found: /b.wav' });
    const garbage = await failure(
      new CliAudioAnalyzer({
        runner: fakeRunner({ stdout: 'nope' }).runner,
        projectDir: '/p',
      }).nullTest({ filePathA: '/a.wav', filePathB: '/b.wav' }),
    );
    expect(garbage).toMatchObject({ code: 'ANALYSIS_FAILED' });
  });
});

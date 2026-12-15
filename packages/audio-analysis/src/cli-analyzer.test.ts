import { AudioAnalysisError } from '@frequencia/core';
import { sampleAnalysis } from '@frequencia/core/testing';
import { describe, expect, it } from 'vitest';

import { CliAudioAnalyzer, cliArguments } from './cli-analyzer.js';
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

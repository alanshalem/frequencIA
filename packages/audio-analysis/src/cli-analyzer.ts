import { fileURLToPath } from 'node:url';

import {
  AudioAnalysisError,
  type AudioAnalysis,
  type AudioAnalysisRequest,
  type AudioAnalyzer,
} from '@frequencia/core';
import { z } from 'zod';

import { nodeProcessRunner, type ProcessRunner } from './process-runner.js';

const DEFAULT_TIMEOUT_MS = 120_000;
const STDERR_TAIL = 400;

const nullableNumber = z.number().nullable();

const analysisSchema = z.object({
  duration_sec: z.number(),
  sample_rate: z.number(),
  channels: z.number(),
  metrics: z.object({
    integrated_lufs: nullableNumber,
    loudness_range_lu: nullableNumber,
    true_peak_dbtp: nullableNumber,
    sample_peak_dbfs: nullableNumber,
    clipped_samples: z.number(),
    dc_offset: nullableNumber,
    crest_factor_db: nullableNumber,
    stereo_correlation: nullableNumber,
    band_energy: z.object({
      sub: nullableNumber,
      low: nullableNumber,
      mid: nullableNumber,
      high_mid: nullableNumber,
      high: nullableNumber,
    }),
    bpm: nullableNumber,
    key: z.object({ key: z.string(), confidence: z.number() }).nullable(),
  }),
  checks: z.array(
    z.object({
      name: z.enum(['target_lufs', 'max_true_peak']),
      passed: z.boolean(),
      actual: nullableNumber,
      expected: z.number().optional(),
      tolerance: z.number().optional(),
      limit: z.number().optional(),
    }),
  ),
  passed: z.boolean(),
  failed_checks: z.array(z.string()),
});

const errorSchema = z.object({
  ok: z.literal(false),
  error: z.object({ code: z.string(), message: z.string() }),
});

export interface CliAudioAnalyzerOptions {
  /** Carpeta del proyecto uv `audio-analysis/`. Default: la del repositorio. */
  projectDir?: string;
  /** Ejecutable de uv. Default "uv". */
  uv?: string;
  runner?: ProcessRunner;
  timeoutMs?: number;
}

/** Carpeta `audio-analysis/` del repositorio (desarrollo; una app empaquetada pasa la suya). */
export function defaultProjectDir(): string {
  return fileURLToPath(new URL('../../../audio-analysis', import.meta.url));
}

/** Argumentos de `uv run` para un pedido. Exportado para testearlo. */
export function cliArguments(projectDir: string, request: AudioAnalysisRequest): string[] {
  const args = ['run', '--quiet', '--project', projectDir, 'analyze', request.filePath, '--json'];
  if (request.targetLufs !== undefined) args.push('--target-lufs', String(request.targetLufs));
  if (request.lufsTolerance !== undefined) {
    args.push('--lufs-tolerance', String(request.lufsTolerance));
  }
  if (request.maxTruePeak !== undefined) args.push('--max-true-peak', String(request.maxTruePeak));
  return args;
}

/** Adaptador Node del puerto de análisis: corre la CLI de Python con `uv run`. */
export class CliAudioAnalyzer implements AudioAnalyzer {
  readonly #projectDir: string;
  readonly #uv: string;
  readonly #runner: ProcessRunner;
  readonly #timeoutMs: number;

  constructor(options: CliAudioAnalyzerOptions = {}) {
    this.#projectDir = options.projectDir ?? defaultProjectDir();
    this.#uv = options.uv ?? 'uv';
    this.#runner = options.runner ?? nodeProcessRunner;
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async analyze(request: AudioAnalysisRequest): Promise<AudioAnalysis> {
    let result;
    try {
      result = await this.#runner(this.#uv, cliArguments(this.#projectDir, request), {
        timeoutMs: this.#timeoutMs,
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new AudioAnalysisError(
          'ANALYZER_UNAVAILABLE',
          `could not run "${this.#uv}": install uv (https://docs.astral.sh/uv/) to analyze audio`,
        );
      }
      throw new AudioAnalysisError(
        'ANALYSIS_FAILED',
        `could not start the analyzer: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (result.timedOut) {
      throw new AudioAnalysisError(
        'ANALYSIS_FAILED',
        `the analysis took more than ${String(Math.round(this.#timeoutMs / 1000))} s and was stopped`,
      );
    }
    const json = parseJson(result.stdout);
    // Exit 0 = todos los chequeos pasan; 1 = alguno falló (igual hay métricas).
    if (result.exitCode === 0 || result.exitCode === 1) {
      const parsed = analysisSchema.safeParse(json);
      if (parsed.success) return parsed.data;
      throw new AudioAnalysisError('ANALYSIS_FAILED', 'the analyzer returned an unexpected output');
    }
    const reported = errorSchema.safeParse(json);
    if (result.exitCode === 2 && reported.success) {
      throw new AudioAnalysisError('BAD_INPUT', reported.data.error.message);
    }
    throw new AudioAnalysisError(
      'ANALYSIS_FAILED',
      `the analyzer failed (exit ${String(result.exitCode)}): ${tail(result.stderr)}`,
    );
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function tail(text: string): string {
  const trimmed = text.trim();
  return trimmed === '' ? 'no error output' : trimmed.slice(-STDERR_TAIL);
}

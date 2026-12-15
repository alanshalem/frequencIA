import { fileURLToPath } from 'node:url';

import {
  AudioAnalysisError,
  type AudioAnalysis,
  type AudioAnalysisRequest,
  type AudioAnalyzer,
} from '@frequencia/core';
import { z } from 'zod';

import { nodeProcessRunner, type ProcessResult, type ProcessRunner } from './process-runner.js';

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

/** Campos de QC (S3) que `analyze` y `analyze-batch` agregan; opcionales por compatibilidad. */
const qcAnalysisSchema = analysisSchema.extend({
  bit_depth: z.number().nullable().optional(),
  subtype: z.string().nullable().optional(),
  codec: z.string().nullable().optional(),
  metrics: analysisSchema.shape.metrics.extend({
    mono_compatibility: nullableNumber.optional(),
    lr_balance_db: nullableNumber.optional(),
  }),
});

const batchEntrySchema = z.union([
  qcAnalysisSchema.extend({ ok: z.literal(true), file: z.string() }),
  z.object({
    ok: z.literal(false),
    file: z.string(),
    error: z.object({ code: z.string(), message: z.string() }),
  }),
]);

const batchSchema = z.object({ ok: z.literal(true), results: z.array(batchEntrySchema) });

const nullTestSchema = z.object({
  ok: z.literal(true),
  file_a: z.string(),
  file_b: z.string(),
  offset_samples: z.number(),
  sample_rate_a: z.number(),
  sample_rate_b: z.number(),
  sample_rate_differs: z.boolean(),
  length_a_samples: z.number(),
  length_b_samples: z.number(),
  length_differs: z.boolean(),
  channels_differ: z.boolean(),
  compared_samples: z.number(),
  gain_db: nullableNumber,
  residual_dbfs: nullableNumber,
  residual_peak_dbfs: nullableNumber,
});

/** Un archivo de `analyze-batch`: el análisis con los campos de QC, o el error de ese archivo. */
export type BatchAnalysisEntry = z.infer<typeof batchEntrySchema>;
/** Resultado de `null-test`; `residual_dbfs` es null si no son comparables (otro sample rate). */
export type NullTestResult = z.infer<typeof nullTestSchema>;

export interface BatchAnalysisRequest {
  /** Rutas absolutas de los stems. */
  filePaths: readonly string[];
}

export interface NullTestRequest {
  filePathA: string;
  filePathB: string;
  /** B llega N muestras tarde respecto de A (negativo: A). Default 0. */
  offsetSamples?: number;
}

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

export function batchArguments(projectDir: string, filePaths: readonly string[]): string[] {
  return ['run', '--quiet', '--project', projectDir, 'analyze-batch', ...filePaths, '--json'];
}

export function nullTestArguments(projectDir: string, request: NullTestRequest): string[] {
  const args = [
    'run',
    '--quiet',
    '--project',
    projectDir,
    'null-test',
    request.filePathA,
    request.filePathB,
    '--json',
  ];
  if (request.offsetSamples !== undefined) {
    args.push('--offset-samples', String(request.offsetSamples));
  }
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
    const result = await this.#execute(cliArguments(this.#projectDir, request));
    const json = parseJson(result.stdout);
    // Exit 0 = todos los chequeos pasan; 1 = alguno falló (igual hay métricas).
    if (result.exitCode === 0 || result.exitCode === 1) {
      const parsed = analysisSchema.safeParse(json);
      if (parsed.success) return parsed.data;
      throw new AudioAnalysisError('ANALYSIS_FAILED', 'the analyzer returned an unexpected output');
    }
    throw this.#failed(result, json);
  }

  /** Analiza varios stems en una corrida. Un archivo malo viene como `{ ok: false }`. */
  async analyzeBatch(request: BatchAnalysisRequest): Promise<BatchAnalysisEntry[]> {
    if (request.filePaths.length === 0) {
      throw new AudioAnalysisError('BAD_INPUT', 'no files to analyze');
    }
    const result = await this.#execute(batchArguments(this.#projectDir, request.filePaths));
    const json = parseJson(result.stdout);
    if (result.exitCode === 0) {
      const parsed = batchSchema.safeParse(json);
      if (parsed.success) return parsed.data.results;
      throw new AudioAnalysisError('ANALYSIS_FAILED', 'the analyzer returned an unexpected output');
    }
    throw this.#failed(result, json);
  }

  /** Residuo (dBFS) de A menos B con la ganancia igualada. */
  async nullTest(request: NullTestRequest): Promise<NullTestResult> {
    const result = await this.#execute(nullTestArguments(this.#projectDir, request));
    const json = parseJson(result.stdout);
    if (result.exitCode === 0) {
      const parsed = nullTestSchema.safeParse(json);
      if (parsed.success) return parsed.data;
      throw new AudioAnalysisError('ANALYSIS_FAILED', 'the analyzer returned an unexpected output');
    }
    throw this.#failed(result, json);
  }

  async #execute(args: string[]): Promise<ProcessResult> {
    let result;
    try {
      result = await this.#runner(this.#uv, args, { timeoutMs: this.#timeoutMs });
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
    return result;
  }

  #failed(result: ProcessResult, json: unknown): AudioAnalysisError {
    const reported = errorSchema.safeParse(json);
    if (result.exitCode === 2 && reported.success) {
      return new AudioAnalysisError('BAD_INPUT', reported.data.error.message);
    }
    return new AudioAnalysisError(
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

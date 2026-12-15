import type {
  AudioAnalysis,
  AudioAnalysisRequest,
  AudioAnalyzer,
  BatchAnalysisEntry,
  BatchAnalysisRequest,
  NullTestRequest,
  NullTestResult,
} from '../domain/audio.js';

export interface FakeAudioOptions {
  /** Resultado por archivo de `analyzeBatch`; por defecto, el análisis fijo para cada ruta. */
  batch?: (filePath: string) => BatchAnalysisEntry;
  /** Resultado de `nullTest` (o error); por defecto, dos archivos idénticos. */
  nullTest?: NullTestResult | Error;
}

/** Analizador falso: devuelve un análisis fijo (o falla) y recuerda los pedidos. */
export class FakeAudioAnalyzer implements AudioAnalyzer {
  readonly requests: AudioAnalysisRequest[] = [];
  readonly batchRequests: BatchAnalysisRequest[] = [];
  readonly nullTestRequests: NullTestRequest[] = [];
  readonly #result: AudioAnalysis | Error;
  readonly #options: FakeAudioOptions;

  constructor(result: AudioAnalysis | Error, options: FakeAudioOptions = {}) {
    this.#result = result;
    this.#options = options;
  }

  analyze(request: AudioAnalysisRequest): Promise<AudioAnalysis> {
    this.requests.push(request);
    return this.#result instanceof Error
      ? Promise.reject(this.#result)
      : Promise.resolve(this.#result);
  }

  analyzeBatch(request: BatchAnalysisRequest): Promise<BatchAnalysisEntry[]> {
    this.batchRequests.push(request);
    if (this.#result instanceof Error) return Promise.reject(this.#result);
    const result = this.#result;
    return Promise.resolve(
      request.filePaths.map(
        (file) => this.#options.batch?.(file) ?? { ...result, ok: true as const, file },
      ),
    );
  }

  nullTest(request: NullTestRequest): Promise<NullTestResult> {
    this.nullTestRequests.push(request);
    const result = this.#options.nullTest ?? sampleNullTest();
    return result instanceof Error ? Promise.reject(result) : Promise.resolve(result);
  }
}

/** Dos archivos idénticos: residuo muy por debajo de lo audible. */
export function sampleNullTest(overrides: Partial<NullTestResult> = {}): NullTestResult {
  return {
    ok: true,
    file_a: 'A',
    file_b: 'B',
    offset_samples: 0,
    sample_rate_a: 44100,
    sample_rate_b: 44100,
    sample_rate_differs: false,
    length_a_samples: 44100,
    length_b_samples: 44100,
    length_differs: false,
    channels_differ: false,
    compared_samples: 44100,
    gain_db: 0,
    residual_dbfs: -140,
    residual_peak_dbfs: -138,
    ...overrides,
  };
}

/** Mezcla sana a -14 LUFS, sin checks. Pisá lo que el test necesite. */
export function sampleAnalysis(overrides: Partial<AudioAnalysis> = {}): AudioAnalysis {
  return {
    duration_sec: 180,
    sample_rate: 44100,
    channels: 2,
    metrics: {
      integrated_lufs: -14.1,
      loudness_range_lu: 6.2,
      true_peak_dbtp: -1.5,
      sample_peak_dbfs: -1.8,
      clipped_samples: 0,
      dc_offset: 0.0001,
      crest_factor_db: 11.4,
      stereo_correlation: 0.62,
      band_energy: { sub: 0.08, low: 0.34, mid: 0.4, high_mid: 0.14, high: 0.04 },
      bpm: 124,
      key: { key: 'A minor', confidence: 0.81 },
      mono_compatibility: 0.4,
      lr_balance_db: 0.2,
    },
    bit_depth: 24,
    subtype: 'PCM_24',
    codec: 'pcm',
    checks: [],
    passed: true,
    failed_checks: [],
    ...overrides,
  };
}

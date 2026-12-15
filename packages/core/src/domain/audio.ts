/**
 * Puerto de análisis de audio ("escuchar la mezcla"). Implementaciones: audio-analysis
 * (adaptador Node que corre la CLI de Python) y FakeAudioAnalyzer (tests).
 */

export interface AudioAnalysisRequest {
  /** Ruta absoluta de un archivo de audio exportado desde Live. */
  filePath: string;
  /** LUFS integrado esperado (por ejemplo -14). */
  targetLufs?: number;
  /** ± LU alrededor del objetivo (la CLI usa 0.5 si no viene). */
  lufsTolerance?: number;
  /** Techo de true peak en dBTP. */
  maxTruePeak?: number;
}

export interface AudioKey {
  key: string;
  confidence: number;
}

/** Métricas de la CLI; null = no medible (silencio, audio muy corto, sin pulso). */
export interface AudioMetrics {
  integrated_lufs: number | null;
  loudness_range_lu: number | null;
  true_peak_dbtp: number | null;
  sample_peak_dbfs: number | null;
  clipped_samples: number;
  dc_offset: number | null;
  crest_factor_db: number | null;
  stereo_correlation: number | null;
  band_energy: Record<'sub' | 'low' | 'mid' | 'high_mid' | 'high', number | null>;
  bpm: number | null;
  key: AudioKey | null;
  /** LU que pierde la suma mono respecto del estéreo (positivo = pérdida). Ausente en CLIs viejas. */
  mono_compatibility?: number | null;
  /** Nivel de L menos el de R, en dB. */
  lr_balance_db?: number | null;
}

export interface AudioCheck {
  name: 'target_lufs' | 'max_true_peak';
  passed: boolean;
  actual: number | null;
  expected?: number;
  tolerance?: number;
  limit?: number;
}

export interface AudioAnalysis {
  duration_sec: number;
  sample_rate: number;
  channels: number;
  /** Formato del archivo (QC): ausentes en CLIs viejas, null si el formato no lo informa. */
  bit_depth?: number | null;
  subtype?: string | null;
  codec?: string | null;
  metrics: AudioMetrics;
  checks: AudioCheck[];
  passed: boolean;
  failed_checks: string[];
}

export interface BatchAnalysisRequest {
  /** Rutas absolutas de los stems. */
  filePaths: readonly string[];
}

/** Un archivo de un lote: el análisis (con campos de QC), o el error de ese archivo. */
export type BatchAnalysisEntry =
  | (AudioAnalysis & { ok: true; file: string })
  | { ok: false; file: string; error: { code: string; message: string } };

export interface NullTestRequest {
  filePathA: string;
  filePathB: string;
  /** B llega N muestras tarde respecto de A (negativo: A). Default 0. */
  offsetSamples?: number;
}

/** Residuo de A menos B con la ganancia igualada; `residual_dbfs` es null si no son comparables. */
export interface NullTestResult {
  ok: true;
  file_a: string;
  file_b: string;
  offset_samples: number;
  sample_rate_a: number;
  sample_rate_b: number;
  sample_rate_differs: boolean;
  length_a_samples: number;
  length_b_samples: number;
  length_differs: boolean;
  channels_differ: boolean;
  compared_samples: number;
  gain_db: number | null;
  residual_dbfs: number | null;
  residual_peak_dbfs: number | null;
}

export interface AudioAnalyzer {
  /** Falla con AudioAnalysisError (archivo ilegible, analizador no disponible...). */
  analyze(request: AudioAnalysisRequest): Promise<AudioAnalysis>;
  /** Analiza varios stems en una corrida; un archivo malo viene como `{ ok: false }`. */
  analyzeBatch(request: BatchAnalysisRequest): Promise<BatchAnalysisEntry[]>;
  /** Residuo en dBFS entre dos archivos (un export contra una referencia). */
  nullTest(request: NullTestRequest): Promise<NullTestResult>;
}

/** Error del analizador. `code`: BAD_INPUT, ANALYZER_UNAVAILABLE, ANALYSIS_FAILED. */
export class AudioAnalysisError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'AudioAnalysisError';
    this.code = code;
  }
}

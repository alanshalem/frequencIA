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
  metrics: AudioMetrics;
  checks: AudioCheck[];
  passed: boolean;
  failed_checks: string[];
}

export interface AudioAnalyzer {
  /** Falla con AudioAnalysisError (archivo ilegible, analizador no disponible...). */
  analyze(request: AudioAnalysisRequest): Promise<AudioAnalysis>;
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

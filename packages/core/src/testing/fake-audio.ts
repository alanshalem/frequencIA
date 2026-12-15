import type { AudioAnalysis, AudioAnalysisRequest, AudioAnalyzer } from '../domain/audio.js';

/** Analizador falso: devuelve un análisis fijo (o falla) y recuerda los pedidos. */
export class FakeAudioAnalyzer implements AudioAnalyzer {
  readonly requests: AudioAnalysisRequest[] = [];
  readonly #result: AudioAnalysis | Error;

  constructor(result: AudioAnalysis | Error) {
    this.#result = result;
  }

  analyze(request: AudioAnalysisRequest): Promise<AudioAnalysis> {
    this.requests.push(request);
    return this.#result instanceof Error
      ? Promise.reject(this.#result)
      : Promise.resolve(this.#result);
  }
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
    },
    checks: [],
    passed: true,
    failed_checks: [],
    ...overrides,
  };
}

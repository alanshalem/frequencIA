import { z } from 'zod';

import { AudioAnalysisError, type AudioAnalysis } from '../../domain/audio.js';
import { defineTool, ToolFailure, ToolInputError } from '../tool.js';

const ABSOLUTE_PATH = /^(?:[A-Za-z]:[\\/]|\/|\\\\)/;
const MAX_BAND_SHARE = 0.9;
/** Pico true por encima del cual un conversor (mp3/aac) puede recortar. */
const TRUE_PEAK_CEILING_DBTP = -1;

/** Avisos objetivos sacados de las métricas; el modelo los traduce a arreglos concretos. */
export function mixWarnings(analysis: AudioAnalysis): string[] {
  const { metrics } = analysis;
  const warnings: string[] = [];
  if (metrics.clipped_samples > 0) {
    warnings.push(
      `${String(metrics.clipped_samples)} clipped samples: lower the master or the loudest tracks`,
    );
  }
  if (metrics.true_peak_dbtp !== null && metrics.true_peak_dbtp > TRUE_PEAK_CEILING_DBTP) {
    warnings.push(
      `true peak ${String(metrics.true_peak_dbtp)} dBTP is above ${String(TRUE_PEAK_CEILING_DBTP)}: leave headroom`,
    );
  }
  if (metrics.dc_offset !== null && metrics.dc_offset > 0.01) {
    warnings.push(`DC offset ${String(metrics.dc_offset)}: high-pass or fix the offending source`);
  }
  if (metrics.stereo_correlation !== null && metrics.stereo_correlation < 0) {
    warnings.push('negative stereo correlation: phase problems, the mix may cancel in mono');
  }
  for (const [band, share] of Object.entries(metrics.band_energy)) {
    if (share !== null && share > MAX_BAND_SHARE) {
      warnings.push(`${band} holds ${String(Math.round(share * 100))}% of the energy`);
    }
  }
  return warnings;
}

export const analyzeMix = defineTool({
  name: 'analyze_mix',
  description:
    "Listen to a rendered mix: measures an audio file the USER exported from Live (Live's API " +
    'cannot render audio, so ask them to export it with File > Export Audio/Video and give ' +
    'you the path). Returns integrated LUFS, loudness range, true peak, sample peak, clipped ' +
    'samples, DC offset, crest factor, stereo correlation, band energy ' +
    '(sub/low/mid/high_mid/high, fractions), BPM and key, plus warnings. Pass target_lufs ' +
    'and/or max_true_peak to check the mix against a target; failed_checks lists what missed.',
  inputSchema: z.object({
    file_path: z
      .string()
      .min(1)
      .max(1000)
      .describe('Absolute path of the exported file, e.g. C:/Exports/mix.wav (WAV best)'),
    target_lufs: z.number().min(-70).max(0).optional().describe('e.g. -14 for streaming'),
    lufs_tolerance: z.number().min(0).max(12).optional().describe('± LU around the target'),
    max_true_peak: z.number().min(-30).max(6).optional().describe('dBTP ceiling, e.g. -1'),
  }),
  destructive: false,
  mutates: false,
  handler: async (ctx, input) => {
    if (ctx.audio === undefined) {
      throw new ToolFailure(
        'AUDIO_ANALYSIS_UNAVAILABLE',
        'audio analysis is not available in this setup (the analyzer is not configured)',
      );
    }
    if (!ABSOLUTE_PATH.test(input.file_path)) {
      throw new ToolInputError('file_path must be an absolute path to the exported audio file');
    }
    let analysis: AudioAnalysis;
    try {
      analysis = await ctx.audio.analyze({
        filePath: input.file_path,
        ...(input.target_lufs === undefined ? {} : { targetLufs: input.target_lufs }),
        ...(input.lufs_tolerance === undefined ? {} : { lufsTolerance: input.lufs_tolerance }),
        ...(input.max_true_peak === undefined ? {} : { maxTruePeak: input.max_true_peak }),
      });
    } catch (error) {
      if (error instanceof AudioAnalysisError) throw new ToolFailure(error.code, error.message);
      throw error;
    }
    return { ...analysis, warnings: mixWarnings(analysis) };
  },
});

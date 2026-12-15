import { z } from 'zod';

import { AudioAnalysisError, type AudioAnalysis, type NullTestResult } from '../../domain/audio.js';
import {
  buildMixReport,
  DELIVERY_TARGETS,
  type MixReport,
  type ReportTarget,
} from '../../domain/report.js';
import type { SessionAudit } from '../../domain/ports.js';
import { probeResultFromWire, probeResultSchema } from './probe.js';
import { defineTool, ToolFailure, ToolInputError } from '../tool.js';

const ABSOLUTE_PATH = /^(?:[A-Za-z]:[\\/]|\/|\\\\)/;
const MAX_FILES = 32;

const targetSchema = z.object({
  preset: z
    .enum(Object.keys(DELIVERY_TARGETS) as [string, ...string[]])
    .optional()
    .describe('Delivery target: streaming -14, apple -16, ebu_r128 -23, atsc_a85 -24 LUFS'),
  lufs: z.number().min(-70).max(0).optional().describe('Custom integrated LUFS target'),
  lufs_tolerance: z.number().min(0).max(12).optional().describe('± LU around the target'),
  max_true_peak: z.number().min(-30).max(6).optional().describe('dBTP ceiling (default -1)'),
  sample_rate: z.number().int().min(8000).max(384000).optional().describe('Delivery rate in Hz'),
  bit_depth: z.number().int().min(8).max(64).optional().describe('Delivery bit depth'),
});

function resolveTarget(input: z.output<typeof targetSchema> | undefined): ReportTarget {
  if (input === undefined) return {};
  const target: ReportTarget = {
    ...(input.preset === undefined ? {} : DELIVERY_TARGETS[input.preset]),
  };
  if (input.lufs !== undefined) {
    target.lufs = input.lufs;
    delete target.name;
  }
  if (input.lufs_tolerance !== undefined) target.lufsTolerance = input.lufs_tolerance;
  if (input.max_true_peak !== undefined) target.maxTruePeak = input.max_true_peak;
  if (input.sample_rate !== undefined) target.sampleRate = input.sample_rate;
  if (input.bit_depth !== undefined) target.bitDepth = input.bit_depth;
  return target;
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const mixReport = defineTool({
  name: 'mix_report',
  description:
    'Technical QC report of the mix (read-only, never changes the set). Audits the Live ' +
    'session (routing, fader/send values, device latency, audio clip formats) and, when the ' +
    'user exported audio, measures the files (clipping, headroom, phase/mono, L/R balance, ' +
    'format, loudness vs a delivery target). Returns findings by severity with where, evidence ' +
    'and what to check, plus what changed since the previous report of the same set. Works with ' +
    'only the session (Live connected) or only files; the report is saved as JSON and Markdown. ' +
    'Pass stems or the bounce as `files` (absolute paths); `reference` runs a null test of the ' +
    'first file against it.',
  inputSchema: z.object({
    files: z
      .array(z.string().min(1).max(1000))
      .max(MAX_FILES)
      .optional()
      .describe('Absolute paths of exported stems or bounce (WAV best)'),
    reference: z
      .string()
      .min(1)
      .max(1000)
      .optional()
      .describe('Absolute path of a reference render; null test against files[0]'),
    target: targetSchema.optional(),
    probes: z
      .array(probeResultSchema)
      .max(64)
      .optional()
      .describe('The `devices` returned by probe_chain: adds the per-device probe findings'),
    set_name: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe('Name of the Live set; reports of the same name are compared with each other'),
  }),
  destructive: false,
  mutates: false,
  handler: async (ctx, input) => {
    const files = input.files ?? [];
    for (const path of [...files, ...(input.reference === undefined ? [] : [input.reference])]) {
      if (!ABSOLUTE_PATH.test(path)) {
        throw new ToolInputError(`"${path}" must be an absolute path`);
      }
    }
    if (input.reference !== undefined && files.length === 0) {
      throw new ToolInputError('reference needs at least one file in files to compare against');
    }

    const notes: string[] = [];
    const unavailable: string[] = [];

    let audit: SessionAudit | undefined;
    try {
      audit = await ctx.gateway.getSessionAudit();
    } catch (error) {
      const text = `session audit unavailable: ${reason(error)}`;
      notes.push(text);
      unavailable.push(text);
    }

    const analyses: { file: string; analysis: AudioAnalysis }[] = [];
    const nullTests: NullTestResult[] = [];
    if (files.length > 0) {
      if (ctx.audio === undefined) {
        const text = 'audio analyzer is not configured: the files were not measured';
        notes.push(text);
        unavailable.push(text);
      } else {
        try {
          for (const entry of await ctx.audio.analyzeBatch({ filePaths: files })) {
            if (entry.ok) analyses.push({ file: entry.file, analysis: entry });
            else notes.push(`${entry.file}: ${entry.error.code}: ${entry.error.message}`);
          }
        } catch (error) {
          if (!(error instanceof AudioAnalysisError)) throw error;
          const text = `file analysis failed (${error.code}): ${error.message}`;
          notes.push(text);
          unavailable.push(text);
        }
        if (input.reference !== undefined && files[0] !== undefined) {
          try {
            nullTests.push(
              await ctx.audio.nullTest({ filePathA: files[0], filePathB: input.reference }),
            );
          } catch (error) {
            if (!(error instanceof AudioAnalysisError)) throw error;
            notes.push(`null test failed (${error.code}): ${error.message}`);
          }
        }
      }
    }

    const probes = (input.probes ?? []).map(probeResultFromWire);
    if (
      audit === undefined &&
      analyses.length === 0 &&
      nullTests.length === 0 &&
      probes.length === 0
    ) {
      throw new ToolFailure(
        'MIX_REPORT_UNAVAILABLE',
        `nothing to report on: ${unavailable.length === 0 ? 'no files were given and the session could not be read' : unavailable.join('; ')}. ` +
          'Connect Live, or give absolute paths of exported audio in `files`.',
      );
    }

    const setName = input.set_name ?? null;
    let previous: MixReport | null = null;
    if (ctx.reports === undefined) {
      notes.push('report store not configured: the report was not saved and not compared');
    } else {
      try {
        previous = await ctx.reports.latest(setName);
      } catch (error) {
        notes.push(`could not read the previous report: ${reason(error)}`);
      }
    }

    const report = buildMixReport(
      {
        ...(audit === undefined ? {} : { audit }),
        analyses,
        nullTests,
        probes,
        target: resolveTarget(input.target),
        setName,
        notes,
      },
      previous ?? undefined,
    );

    let saved: { json: string; markdown: string } | null = null;
    if (ctx.reports !== undefined) {
      try {
        const result = await ctx.reports.save(report);
        saved = { json: result.jsonPath, markdown: result.markdownPath };
      } catch (error) {
        report.notes.push(`could not save the report: ${reason(error)}`);
      }
    }
    return { report, saved };
  },
});

/**
 * Informe técnico de mezcla: reglas puras sobre la auditoría del set (Live) y las mediciones de
 * audio exportado. Solo informa hechos y qué revisar; nunca ordena cómo arreglarlo.
 */

import type { AudioAnalysis, NullTestResult } from './audio.js';
import type { DeviceProbeResult } from './probe.js';
import type { AuditDevice, AuditTrack, SessionAudit } from './ports.js';

export type Severity = 'error' | 'warning' | 'info';
export type Area =
  'gain' | 'clipping' | 'stereo' | 'phase' | 'latency' | 'format' | 'routing' | 'loudness';

export interface FindingWhere {
  track?: string;
  device?: string;
  file?: string;
}

export interface Finding {
  /** Estable entre informes: sirve para comparar un informe con el anterior. */
  id: string;
  severity: Severity;
  area: Area;
  where: FindingWhere;
  evidence: string;
  check: string;
  /** Cuánto se pasa del límite (misma unidad para un mismo id); sirve para ver si empeoró. */
  magnitude: number;
}

/** Objetivo de entrega. Todo opcional: lo que falta no se evalúa. */
export interface ReportTarget {
  name?: string;
  /** LUFS integrado esperado. */
  lufs?: number;
  /** ± LU alrededor del objetivo. Default 0.5. */
  lufsTolerance?: number;
  /** Techo de true peak en dBTP. Default -1. */
  maxTruePeak?: number;
  sampleRate?: number;
  bitDepth?: number;
}

export const DELIVERY_TARGETS: Readonly<Record<string, ReportTarget>> = {
  streaming: { name: 'streaming', lufs: -14, lufsTolerance: 1, maxTruePeak: -1 },
  apple: { name: 'apple', lufs: -16, lufsTolerance: 1, maxTruePeak: -1 },
  ebu_r128: { name: 'ebu_r128', lufs: -23, lufsTolerance: 0.5, maxTruePeak: -1 },
  atsc_a85: { name: 'atsc_a85', lufs: -24, lufsTolerance: 2, maxTruePeak: -2 },
};

export const DEFAULT_LUFS_TOLERANCE = 0.5;
export const DEFAULT_MAX_TRUE_PEAK = -1;
export const FULL_SCALE_MARGIN_DB = 0.1;
export const CORRELATION_ERROR_BELOW = 0;
export const CORRELATION_WARNING_BELOW = 0.3;
export const MONO_DROP_WARNING_ABOVE_LU = 3;
export const LR_BALANCE_WARNING_ABOVE_DB = 1.5;
/** Sonda en vivo: un device que agrega más que esto de nivel RMS se informa. */
export const PROBE_GAIN_WARNING_ABOVE_DB = 6;
/** Codecs con pérdida: un stem en uno de estos ya perdió información. */
export const LOSSY_CODECS: ReadonlySet<string> = new Set([
  'mp3',
  'aac',
  'wma',
  'vorbis',
  'opus',
  'ogg',
]);

export interface FileMeasurement {
  file: string;
  analysis: AudioAnalysis;
}

export interface MixReportInput {
  audit?: SessionAudit;
  analyses?: readonly FileMeasurement[];
  nullTests?: readonly NullTestResult[];
  /** Resultados de `probe_chain` (medición por device con la sonda de Max for Live). */
  probes?: readonly DeviceProbeResult[];
  target?: ReportTarget;
  setName?: string | null;
  generatedAt?: string;
  notes?: readonly string[];
}

export interface FindingWorsened {
  before: Finding;
  after: Finding;
}

export interface ReportChanges {
  new: Finding[];
  resolved: Finding[];
  worsened: FindingWorsened[];
}

export interface MixReport {
  generatedAt: string;
  setName: string | null;
  target: ReportTarget;
  /** `probes`: cuántos devices se midieron con la sonda (ausente si no hubo). */
  sources: { audit: boolean; files: string[]; probes?: number };
  counts: Record<Severity, number>;
  findings: Finding[];
  nullTests: NullTestResult[];
  notes: string[];
  changes?: ReportChanges;
}

const SEVERITY_RANK: Record<Severity, number> = { info: 0, warning: 1, error: 2 };

function fmt(value: number): string {
  return String(Math.round(value * 100) / 100);
}

type Rule = (input: MixReportInput, target: ReportTarget) => Finding[];

const fileRules =
  (rule: (file: string, analysis: AudioAnalysis, target: ReportTarget) => Finding[]): Rule =>
  (input, target) =>
    (input.analyses ?? []).flatMap(({ file, analysis }) => rule(file, analysis, target));

const clippingRule = fileRules((file, { metrics }, target) => {
  const found: Finding[] = [];
  if (metrics.clipped_samples > 0) {
    found.push({
      id: `clipping:clipped:${file}`,
      severity: 'error',
      area: 'clipping',
      where: { file },
      evidence: `${String(metrics.clipped_samples)} clipped sample${metrics.clipped_samples === 1 ? '' : 's'} in the file`,
      check:
        'Check which track or device drives the file into full scale, and whether the clipping is in the source or was added in the chain.',
      magnitude: metrics.clipped_samples,
    });
  }
  const ceiling = target.maxTruePeak ?? DEFAULT_MAX_TRUE_PEAK;
  if (metrics.true_peak_dbtp !== null && metrics.true_peak_dbtp > ceiling) {
    found.push({
      id: `clipping:true-peak:${file}`,
      severity: 'warning',
      area: 'clipping',
      where: { file },
      evidence: `true peak ${fmt(metrics.true_peak_dbtp)} dBTP is above the ${fmt(ceiling)} dBTP ceiling`,
      check:
        'Check the headroom of the last stage before export; lossy conversion (mp3/aac) can clip peaks above the ceiling.',
      magnitude: metrics.true_peak_dbtp - ceiling,
    });
  }
  return found;
});

const gainRule = fileRules((file, { metrics }) => {
  const peak = metrics.sample_peak_dbfs;
  if (peak === null || peak < -FULL_SCALE_MARGIN_DB) return [];
  const over = peak > 0;
  return [
    {
      id: `gain:sample-peak:${file}`,
      severity: over ? 'error' : 'warning',
      area: 'gain',
      where: { file },
      evidence: over
        ? `sample peak ${fmt(peak)} dBFS is above full scale`
        : `sample peak ${fmt(peak)} dBFS is within ${fmt(FULL_SCALE_MARGIN_DB)} dB of full scale`,
      check:
        'Check the level of this stem/track at its source and at each gain stage before the export.',
      magnitude: peak + FULL_SCALE_MARGIN_DB,
    },
  ];
});

const stereoRule = fileRules((file, { metrics }) => {
  const found: Finding[] = [];
  const correlation = metrics.stereo_correlation;
  if (correlation !== null && correlation < CORRELATION_WARNING_BELOW) {
    found.push({
      id: `phase:correlation:${file}`,
      severity: correlation < CORRELATION_ERROR_BELOW ? 'error' : 'warning',
      area: 'phase',
      where: { file },
      evidence: `stereo correlation ${fmt(correlation)} (below ${fmt(CORRELATION_WARNING_BELOW)} is a warning, below 0 an error)`,
      check:
        'Check for polarity inversions, wide stereo effects and out-of-phase layers; listen to the file in mono.',
      magnitude: CORRELATION_WARNING_BELOW - correlation,
    });
  }
  const drop = metrics.mono_compatibility;
  if (drop !== null && drop !== undefined && drop > MONO_DROP_WARNING_ABOVE_LU) {
    found.push({
      id: `phase:mono-drop:${file}`,
      severity: 'warning',
      area: 'phase',
      where: { file },
      evidence: `the mono sum is ${fmt(drop)} LU quieter than the stereo mix (more than ${fmt(MONO_DROP_WARNING_ABOVE_LU)} LU)`,
      check:
        'Check what cancels when L and R are summed: wide stereo, phasey layers, chorus or delay.',
      magnitude: drop - MONO_DROP_WARNING_ABOVE_LU,
    });
  }
  const balance = metrics.lr_balance_db;
  if (
    balance !== null &&
    balance !== undefined &&
    Math.abs(balance) > LR_BALANCE_WARNING_ABOVE_DB
  ) {
    found.push({
      id: `stereo:balance:${file}`,
      severity: 'warning',
      area: 'stereo',
      where: { file },
      evidence: `L/R balance ${fmt(balance)} dB: ${balance > 0 ? 'left' : 'right'} is louder (more than ${fmt(LR_BALANCE_WARNING_ABOVE_DB)} dB)`,
      check:
        'Check pans, stereo widening and any one-sided element, in case the imbalance is not intended.',
      magnitude: Math.abs(balance) - LR_BALANCE_WARNING_ABOVE_DB,
    });
  }
  return found;
});

const loudnessRule = fileRules((file, { metrics }, target) => {
  const lufs = metrics.integrated_lufs;
  if (target.lufs === undefined || lufs === null) return [];
  const tolerance = target.lufsTolerance ?? DEFAULT_LUFS_TOLERANCE;
  const distance = Math.abs(lufs - target.lufs);
  if (distance <= tolerance) return [];
  const label = target.name === undefined ? '' : ` (${target.name})`;
  return [
    {
      id: `loudness:integrated:${file}`,
      severity: 'warning',
      area: 'loudness',
      where: { file },
      evidence: `integrated loudness ${fmt(lufs)} LUFS is ${fmt(distance)} LU ${lufs > target.lufs ? 'above' : 'below'} the ${fmt(target.lufs)} LUFS target${label} ± ${fmt(tolerance)} LU`,
      check: 'Check the level of the master chain against the delivery target.',
      magnitude: distance - tolerance,
    },
  ];
});

const formatFileRule = fileRules((file, analysis, target) => {
  const found: Finding[] = [];
  if (target.sampleRate !== undefined && analysis.sample_rate !== target.sampleRate) {
    found.push({
      id: `format:sample-rate:${file}`,
      severity: 'warning',
      area: 'format',
      where: { file },
      evidence: `sample rate ${String(analysis.sample_rate)} Hz, the delivery target is ${String(target.sampleRate)} Hz`,
      check: 'Check the export settings (sample rate) and any sample-rate conversion in the path.',
      magnitude: 1,
    });
  }
  const depth = analysis.bit_depth;
  if (
    target.bitDepth !== undefined &&
    depth !== null &&
    depth !== undefined &&
    depth !== target.bitDepth
  ) {
    found.push({
      id: `format:bit-depth:${file}`,
      severity: 'warning',
      area: 'format',
      where: { file },
      evidence: `${String(depth)}-bit file, the delivery target is ${String(target.bitDepth)}-bit`,
      check: 'Check the export settings (bit depth) and the dither stage.',
      magnitude: 1,
    });
  }
  const codec = analysis.codec;
  if (codec !== null && codec !== undefined && LOSSY_CODECS.has(codec)) {
    found.push({
      id: `format:lossy:${file}`,
      severity: 'warning',
      area: 'format',
      where: { file },
      evidence: `the file is encoded with a lossy codec (${codec})`,
      check: 'Check that stems and bounces come from a lossless export (WAV/AIFF/FLAC).',
      magnitude: 1,
    });
  }
  return found;
});

const nullTestRule: Rule = (input) =>
  (input.nullTests ?? []).flatMap((test) => {
    const reasons: string[] = [];
    if (test.sample_rate_differs) {
      reasons.push(
        `sample rates differ (${String(test.sample_rate_a)} vs ${String(test.sample_rate_b)} Hz)`,
      );
    }
    if (test.length_differs) {
      reasons.push(
        `lengths differ (${String(test.length_a_samples)} vs ${String(test.length_b_samples)} samples)`,
      );
    }
    if (test.channels_differ) reasons.push('channel counts differ');
    if (reasons.length === 0) return [];
    return [
      {
        id: `format:null-test:${test.file_a}:${test.file_b}`,
        severity: 'info' as const,
        area: 'format' as const,
        where: { file: test.file_a },
        evidence: `null test against ${test.file_b}: ${reasons.join('; ')}`,
        check:
          'Check that both files come from the same export settings before trusting the residual.',
        magnitude: 1,
      },
    ];
  });

interface AuditEntry {
  track: AuditTrack;
  key: string;
}

function entries(audit: SessionAudit): AuditEntry[] {
  return [...audit.tracks, ...audit.returns].map((track) => ({
    track,
    key: `${track.kind}:${String(track.index)}`,
  }));
}

function activeLatency(device: AuditDevice): number {
  return device.isOn === false ? 0 : (device.latencyInSamples ?? 0);
}

const latencyRule: Rule = (input) => {
  if (input.audit === undefined) return [];
  const found: Finding[] = [];
  const totals: { entry: AuditEntry; samples: number; ms: number }[] = [];
  for (const entry of entries(input.audit)) {
    let samples = 0;
    let ms = 0;
    for (const device of entry.track.devices) {
      const latency = activeLatency(device);
      if (latency <= 0) continue;
      samples += latency;
      ms += device.latencyInMs ?? 0;
      found.push({
        id: `latency:device:${entry.key}:${String(device.index)}`,
        severity: 'info',
        area: 'latency',
        where: { track: entry.track.name, device: device.name },
        evidence: `${device.name} reports ${String(latency)} samples of latency${device.latencyInMs === null ? '' : ` (${fmt(device.latencyInMs)} ms)`}`,
        check:
          'Live compensates this in playback; check it when monitoring or recording through the track.',
        magnitude: latency,
      });
    }
    totals.push({ entry, samples, ms });
  }
  const counts = new Map<number, number>();
  for (const { samples } of totals) counts.set(samples, (counts.get(samples) ?? 0) + 1);
  if (counts.size > 1) {
    const usual = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 0;
    for (const { entry, samples, ms } of totals) {
      if (samples === usual) continue;
      found.push({
        id: `latency:total:${entry.key}`,
        severity: 'info',
        area: 'latency',
        where: { track: entry.track.name },
        evidence: `total device latency ${String(samples)} samples (${fmt(ms)} ms) against ${String(usual)} samples on most tracks`,
        check:
          'Playback hides the difference through delay compensation; check live monitoring, recording and any track with compensation off.',
        magnitude: Math.abs(samples - usual),
      });
    }
  }
  return found;
};

const sampleRateRule: Rule = (input) => {
  if (input.audit === undefined) return [];
  const clips = new Map<string, { track: string; file: string; rate: number }>();
  for (const { track } of entries(input.audit)) {
    for (const clip of [...track.sessionClips, ...track.arrangementClips]) {
      if (clip.sampleRate === null) continue;
      const file = clip.filePath ?? clip.name;
      clips.set(`${track.name}\u0000${file}`, { track: track.name, file, rate: clip.sampleRate });
    }
  }
  const unique = new Map<string, number>();
  for (const clip of clips.values()) unique.set(clip.file, clip.rate);
  const counts = new Map<number, number>();
  for (const rate of unique.values()) counts.set(rate, (counts.get(rate) ?? 0) + 1);
  if (counts.size < 2) return [];
  const majority = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 0;
  return [...clips.values()]
    .filter((clip) => clip.rate !== majority)
    .map((clip) => ({
      id: `format:clip-rate:${clip.track}:${clip.file}`,
      severity: 'warning' as const,
      area: 'format' as const,
      where: { track: clip.track, file: clip.file },
      evidence: `audio clip at ${String(clip.rate)} Hz while most of the session's clips are ${String(majority)} Hz`,
      check:
        'Check whether the file was converted on import (Live resamples it) and where it came from.',
      magnitude: 1,
    }));
};

const routingRule: Rule = (input) => {
  if (input.audit === undefined) return [];
  const { audit } = input;
  const found: Finding[] = [];
  for (const { track, key } of entries(audit)) {
    const output = track.outputRouting.type;
    // Live muestra "No Output" en un track MIDI sin instrumento: no es un ruteo perdido.
    const silentByDesign = output === 'No Output' && track.devices.length === 0;
    if (output !== null && !silentByDesign && (output === '' || output === 'No Output')) {
      found.push({
        id: `routing:no-output:${key}`,
        severity: 'warning',
        area: 'routing',
        where: { track: track.name },
        evidence: `output is ${output === '' ? 'empty' : '"No Output"'}: the track reaches no destination`,
        check: 'Check whether the track is meant to be silent or the routing was lost.',
        magnitude: 1,
      });
    }
    for (const send of track.sends) {
      const target =
        audit.returns[send.index]?.name === send.returnName
          ? audit.returns[send.index]
          : audit.returns.find((candidate) => candidate.name === send.returnName);
      if (send.value !== null && send.value > 0 && target?.mute === true) {
        found.push({
          id: `routing:send-to-muted:${key}:${String(send.index)}`,
          severity: 'warning',
          area: 'routing',
          where: { track: track.name },
          evidence: `send to ${send.returnName} is above zero (${send.display ?? fmt(send.value)}) but that return is muted`,
          check: 'Check whether the muted return is intended; the send adds nothing to the mix.',
          magnitude: send.value,
        });
      }
    }
    for (const device of track.devices) {
      if (device.isOn === false) {
        found.push({
          id: `routing:device-off:${key}:${String(device.index)}`,
          severity: 'info',
          area: 'routing',
          where: { track: track.name, device: device.name },
          evidence: `${device.name} is disabled in the chain`,
          check: 'Check whether it was left off by mistake.',
          magnitude: 1,
        });
      }
    }
    if (track.isGroup && !audit.tracks.some((member) => member.groupIndex === track.index)) {
      found.push({
        id: `routing:empty-group:${key}`,
        severity: 'info',
        area: 'routing',
        where: { track: track.name },
        evidence: 'the group has no member tracks',
        check: 'Check whether the group is a leftover.',
        magnitude: 1,
      });
    }
  }
  return found;
};

const probeRule: Rule = (input) =>
  (input.probes ?? []).flatMap((probe) => {
    const found: Finding[] = [];
    const key = `${probe.trackName}:${String(probe.deviceIndex)}:${probe.deviceName}`;
    const where = { track: probe.trackName, device: probe.deviceName };
    if (probe.gainDb !== null && probe.gainDb > PROBE_GAIN_WARNING_ABOVE_DB) {
      found.push({
        id: `gain:probe-gain:${key}`,
        severity: 'warning',
        area: 'gain',
        where,
        evidence: `${probe.deviceName} adds ${fmt(probe.gainDb)} dB of RMS level (${fmt(probe.inputRmsDb)} dBFS in, ${fmt(probe.outputRmsDb)} dBFS out)`,
        check:
          'Check the output gain, make-up gain or drive of the device and whether that level change is intended; the next device in the chain receives it.',
        magnitude: probe.gainDb - PROBE_GAIN_WARNING_ABOVE_DB,
      });
    }
    if (probe.outputClipped > 0 && probe.inputClipped === 0) {
      found.push({
        id: `clipping:probe-clip:${key}`,
        severity: 'error',
        area: 'clipping',
        where,
        evidence: `${String(probe.outputClipped)} clipped sample${probe.outputClipped === 1 ? '' : 's'} at the output of ${probe.deviceName} while its input has none`,
        check:
          'Check the level the device receives and its output gain or ceiling: the clipping starts at this device, not before it.',
        magnitude: probe.outputClipped,
      });
    }
    return found;
  });

const RULES: readonly Rule[] = [
  clippingRule,
  gainRule,
  stereoRule,
  latencyRule,
  sampleRateRule,
  formatFileRule,
  nullTestRule,
  routingRule,
  loudnessRule,
  probeRule,
];

/** Informe: los hallazgos ordenados por severidad y, si hay uno previo, qué cambió. */
export function buildMixReport(input: MixReportInput, previous?: MixReport): MixReport {
  const target = input.target ?? {};
  const findings = RULES.flatMap((rule) => rule(input, target)).sort(
    (a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity],
  );
  const counts: Record<Severity, number> = { error: 0, warning: 0, info: 0 };
  for (const finding of findings) counts[finding.severity] += 1;
  const report: MixReport = {
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    setName: input.setName ?? null,
    target,
    sources: {
      audit: input.audit !== undefined,
      files: (input.analyses ?? []).map(({ file }) => file),
      ...((input.probes ?? []).length === 0 ? {} : { probes: (input.probes ?? []).length }),
    },
    counts,
    findings,
    nullTests: [...(input.nullTests ?? [])],
    notes: [...(input.notes ?? [])],
  };
  if (previous !== undefined) report.changes = diffReports(report, previous);
  return report;
}

/** Nuevos, resueltos y empeorados (más severidad, o la misma pero más lejos del límite). */
export function diffReports(current: MixReport, previous: MixReport): ReportChanges {
  const before = new Map(previous.findings.map((finding) => [finding.id, finding]));
  const now = new Map(current.findings.map((finding) => [finding.id, finding]));
  const changes: ReportChanges = { new: [], resolved: [], worsened: [] };
  for (const finding of current.findings) {
    const old = before.get(finding.id);
    if (old === undefined) {
      changes.new.push(finding);
    } else if (
      SEVERITY_RANK[finding.severity] > SEVERITY_RANK[old.severity] ||
      (finding.severity === old.severity && finding.magnitude > old.magnitude)
    ) {
      changes.worsened.push({ before: old, after: finding });
    }
  }
  for (const finding of previous.findings) {
    if (!now.has(finding.id)) changes.resolved.push(finding);
  }
  return changes;
}

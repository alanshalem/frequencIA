import { describe, expect, it } from 'vitest';

import { sampleAnalysis } from '../testing/fake-audio.js';
import type { AudioAnalysis, AudioMetrics } from './audio.js';
import type { DeviceProbeResult } from './probe.js';
import type { AuditDevice, AuditTrack, SessionAudit } from './ports.js';
import { buildMixReport, DELIVERY_TARGETS, diffReports, type Finding } from './report.js';

function metrics(overrides: Partial<AudioMetrics>): AudioAnalysis {
  const base = sampleAnalysis();
  return { ...base, metrics: { ...base.metrics, ...overrides } };
}

const FILE = 'C:/Exports/stem.wav';

function findings(analysis: AudioAnalysis, target = {}): Finding[] {
  return buildMixReport({ analyses: [{ file: FILE, analysis }], target }).findings;
}

function ids(list: Finding[]): string[] {
  return list.map((finding) => finding.id);
}

function track(overrides: Partial<AuditTrack> = {}): AuditTrack {
  return {
    index: 0,
    kind: 'track',
    name: 'Drums',
    color: null,
    isGroup: false,
    groupIndex: null,
    mute: false,
    solo: false,
    inputRouting: { type: null, channel: null },
    outputRouting: { type: 'Master', channel: null },
    volume: { value: 0.85, display: '0.0 dB' },
    pan: { value: 0, display: 'C' },
    sends: [],
    devices: [],
    sessionClips: [],
    arrangementClips: [],
    ...overrides,
  };
}

function device(overrides: Partial<AuditDevice> = {}): AuditDevice {
  return {
    index: 0,
    name: 'Limiter',
    className: 'Limiter',
    isOn: true,
    latencyInSamples: 0,
    latencyInMs: 0,
    ...overrides,
  };
}

function audit(tracks: AuditTrack[], returns: AuditTrack[] = []): SessionAudit {
  return { tracks, returns, master: track({ index: 0, kind: 'master', name: 'Master' }) };
}

function fromAudit(session: SessionAudit, target = {}): Finding[] {
  return buildMixReport({ audit: session, target }).findings;
}

describe('buildMixReport: clean input', () => {
  it('reports nothing for a healthy mix and counts severities', () => {
    const report = buildMixReport({
      audit: audit([track()]),
      analyses: [{ file: FILE, analysis: sampleAnalysis() }],
    });
    expect(report.findings).toEqual([]);
    expect(report.counts).toEqual({ error: 0, warning: 0, info: 0 });
    expect(report.changes).toBeUndefined();
  });

  it('reports nothing for an empty input', () => {
    expect(buildMixReport({}).findings).toEqual([]);
  });
});

describe('clipping rule', () => {
  it('errors on any clipped sample, citing the count and the file', () => {
    const [finding, ...rest] = findings(metrics({ clipped_samples: 1 }));
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({
      severity: 'error',
      area: 'clipping',
      where: { file: FILE },
    });
    expect(finding?.evidence).toContain('1 clipped sample');
    expect(finding?.check.length).toBeGreaterThan(0);
  });

  it('does not report zero clipped samples', () => {
    expect(findings(metrics({ clipped_samples: 0 }))).toEqual([]);
  });

  it('warns when true peak is above the default -1 dBTP ceiling, not at it', () => {
    expect(findings(metrics({ true_peak_dbtp: -1 }))).toEqual([]);
    const [finding] = findings(metrics({ true_peak_dbtp: -0.9 }));
    expect(finding).toMatchObject({ severity: 'warning', area: 'clipping' });
    expect(finding?.evidence).toContain('-0.9 dBTP');
  });

  it('uses the target ceiling when there is one', () => {
    expect(findings(metrics({ true_peak_dbtp: -1.5 }), { maxTruePeak: -2 })).toHaveLength(1);
    expect(findings(metrics({ true_peak_dbtp: -2 }), { maxTruePeak: -2 })).toEqual([]);
  });
});

describe('gain staging rule', () => {
  it('errors when the sample peak is above 0 dBFS', () => {
    const [finding] = findings(metrics({ sample_peak_dbfs: 0.3 }));
    expect(finding).toMatchObject({ severity: 'error', area: 'gain', where: { file: FILE } });
  });

  it('warns within 0.1 dB of full scale, boundary included', () => {
    const [finding] = findings(metrics({ sample_peak_dbfs: -0.1 }));
    expect(finding).toMatchObject({ severity: 'warning', area: 'gain' });
    expect(findings(metrics({ sample_peak_dbfs: -0.11 }))).toEqual([]);
  });

  it('treats exactly 0 dBFS as a warning, not an error', () => {
    expect(findings(metrics({ sample_peak_dbfs: 0 }))[0]?.severity).toBe('warning');
  });
});

describe('stereo and phase rules', () => {
  it('errors on negative correlation', () => {
    const [finding] = findings(metrics({ stereo_correlation: -0.01 }));
    expect(finding).toMatchObject({ severity: 'error', area: 'phase' });
  });

  it('warns below 0.3, with 0 as a warning and 0.3 clean', () => {
    expect(findings(metrics({ stereo_correlation: 0 }))[0]).toMatchObject({
      severity: 'warning',
      area: 'phase',
    });
    expect(findings(metrics({ stereo_correlation: 0.29 }))[0]?.severity).toBe('warning');
    expect(findings(metrics({ stereo_correlation: 0.3 }))).toEqual([]);
  });

  it('warns when the mono sum loses more than 3 LU, not at 3', () => {
    expect(findings(metrics({ mono_compatibility: 3 }))).toEqual([]);
    const [finding] = findings(metrics({ mono_compatibility: 3.1 }));
    expect(finding).toMatchObject({ severity: 'warning', area: 'phase' });
    expect(finding?.evidence).toContain('3.1 LU');
  });

  it('warns when |L-R| is above 1.5 dB in either direction, not at 1.5', () => {
    expect(findings(metrics({ lr_balance_db: 1.5 }))).toEqual([]);
    expect(findings(metrics({ lr_balance_db: -1.5 }))).toEqual([]);
    const right = findings(metrics({ lr_balance_db: 1.6 }))[0];
    expect(right).toMatchObject({ severity: 'warning', area: 'stereo' });
    expect(right?.evidence).toContain('left is louder');
    expect(findings(metrics({ lr_balance_db: -1.6 }))[0]?.evidence).toContain('right is louder');
  });

  it('skips metrics the analyzer could not measure', () => {
    expect(
      findings(
        metrics({ stereo_correlation: null, mono_compatibility: null, lr_balance_db: null }),
      ),
    ).toEqual([]);
  });
});

describe('latency rule', () => {
  it('lists each device with latency per track as info, and skips zero or unknown', () => {
    const session = audit([
      track({
        devices: [
          device({ index: 0, name: 'EQ', latencyInSamples: 0 }),
          device({ index: 1, name: 'Limiter', latencyInSamples: 64, latencyInMs: 1.45 }),
          device({ index: 2, name: 'Mystery', latencyInSamples: null, latencyInMs: null }),
        ],
      }),
    ]);
    const list = fromAudit(session).filter((finding) => finding.area === 'latency');
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      severity: 'info',
      where: { track: 'Drums', device: 'Limiter' },
    });
    expect(list[0]?.evidence).toContain('64 samples');
    expect(list[0]?.evidence).toContain('1.45 ms');
  });

  it('ignores devices that are off', () => {
    const session = audit([
      track({ devices: [device({ isOn: false, latencyInSamples: 64, latencyInMs: 1 })] }),
    ]);
    expect(fromAudit(session).filter((finding) => finding.area === 'latency')).toEqual([]);
  });

  it('adds a per-track total when totals differ between tracks', () => {
    const session = audit([
      track({
        index: 0,
        name: 'Drums',
        devices: [device({ latencyInSamples: 64, latencyInMs: 1.45 })],
      }),
      track({ index: 1, name: 'Bass' }),
      track({ index: 2, name: 'Keys' }),
    ]);
    const totals = fromAudit(session).filter((finding) => finding.id.startsWith('latency:total'));
    expect(totals).toHaveLength(1);
    expect(totals[0]).toMatchObject({ severity: 'info', where: { track: 'Drums' } });
    expect(totals[0]?.evidence).toContain('64 samples');
  });

  it('adds no total when every track has the same latency', () => {
    const same = [
      track({ index: 0, devices: [device({ latencyInSamples: 64, latencyInMs: 1 })] }),
      track({
        index: 1,
        name: 'Bass',
        devices: [device({ latencyInSamples: 64, latencyInMs: 1 })],
      }),
    ];
    expect(
      fromAudit(audit(same)).filter((finding) => finding.id.startsWith('latency:total')),
    ).toEqual([]);
  });
});

describe('format rules', () => {
  const clip = (filePath: string, sampleRate: number | null) => ({
    name: 'c',
    filePath,
    sampleRate,
    sceneIndex: 0,
  });

  it('flags audio clips whose sample rate differs from the session majority', () => {
    const session = audit([
      track({
        index: 0,
        sessionClips: [clip('a.wav', 44100), clip('b.wav', 44100), clip('odd.wav', 48000)],
      }),
    ]);
    const list = fromAudit(session).filter((finding) => finding.area === 'format');
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      severity: 'warning',
      where: { track: 'Drums', file: 'odd.wav' },
    });
    expect(list[0]?.evidence).toContain('48000');
    expect(list[0]?.evidence).toContain('44100');
  });

  it('does not flag clips when all share the rate or the rate is unknown', () => {
    const session = audit([
      track({ sessionClips: [clip('a.wav', 44100), clip('b.wav', null), clip('c.wav', 44100)] }),
    ]);
    expect(fromAudit(session)).toEqual([]);
  });

  it('flags a file whose sample rate or bit depth differs from the delivery target', () => {
    const analysis = { ...sampleAnalysis(), sample_rate: 48000, bit_depth: 16 };
    const list = findings(analysis, { sampleRate: 44100, bitDepth: 24 });
    expect(list.map((finding) => finding.area)).toEqual(['format', 'format']);
    expect(list[0]?.evidence).toContain('48000');
    expect(list[1]?.evidence).toContain('16-bit');
    expect(findings(sampleAnalysis(), { sampleRate: 44100, bitDepth: 24 })).toEqual([]);
  });

  it('does not judge the bit depth when the file does not report one', () => {
    expect(findings({ ...sampleAnalysis(), bit_depth: null }, { bitDepth: 24 })).toEqual([]);
  });

  it('flags a lossy codec in a stem', () => {
    const [finding] = findings({ ...sampleAnalysis(), codec: 'mp3' });
    expect(finding).toMatchObject({ severity: 'warning', area: 'format', where: { file: FILE } });
    expect(finding?.evidence).toContain('mp3');
    expect(findings({ ...sampleAnalysis(), codec: 'flac' })).toEqual([]);
  });
});

describe('routing rules', () => {
  it('stays silent on No Output for a track without devices (Live: MIDI track, no instrument)', () => {
    const session = audit([track({ outputRouting: { type: 'No Output', channel: '' } })]);
    expect(fromAudit(session).filter((finding) => finding.area === 'routing')).toEqual([]);
  });

  it('warns on a track or return with No Output or an empty output', () => {
    const session = audit(
      [track({ outputRouting: { type: 'No Output', channel: null }, devices: [device()] })],
      [
        track({
          index: 0,
          kind: 'return',
          name: 'A-Reverb',
          outputRouting: { type: '', channel: null },
        }),
      ],
    );
    const list = fromAudit(session);
    expect(list.map((finding) => [finding.severity, finding.area, finding.where.track])).toEqual([
      ['warning', 'routing', 'Drums'],
      ['warning', 'routing', 'A-Reverb'],
    ]);
  });

  it('does not flag unknown routing (null) or the master', () => {
    const session = audit([track({ outputRouting: { type: null, channel: null } })]);
    expect(fromAudit(session)).toEqual([]);
  });

  it('warns on a send above zero to a muted return, not at zero or to an active return', () => {
    const send = (index: number, value: number) => ({
      index,
      returnName: `R${String(index)}`,
      value,
      display: null,
    });
    const returns = [
      track({ index: 0, kind: 'return', name: 'R0', mute: true }),
      track({ index: 1, kind: 'return', name: 'R1', mute: false }),
    ];
    const list = fromAudit(audit([track({ sends: [send(0, 0.4), send(1, 0.4)] })], returns));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      severity: 'warning',
      area: 'routing',
      where: { track: 'Drums' },
    });
    expect(list[0]?.evidence).toContain('R0');
    expect(fromAudit(audit([track({ sends: [send(0, 0)] })], returns))).toEqual([]);
  });

  it('reports a disabled device in a chain as info', () => {
    const session = audit([track({ devices: [device({ name: 'Comp', isOn: false })] })]);
    expect(fromAudit(session)).toMatchObject([
      { severity: 'info', area: 'routing', where: { track: 'Drums', device: 'Comp' } },
    ]);
  });

  it('reports a group with no members as info, and not one that has members', () => {
    const empty = audit([track({ index: 0, name: 'Group', isGroup: true })]);
    expect(fromAudit(empty)).toMatchObject([
      { severity: 'info', area: 'routing', where: { track: 'Group' } },
    ]);
    const full = audit([
      track({ index: 0, name: 'Group', isGroup: true }),
      track({ index: 1, name: 'Kick', groupIndex: 0 }),
    ]);
    expect(fromAudit(full)).toEqual([]);
  });
});

describe('loudness rule', () => {
  const at = (lufs: number | null, target: object) =>
    findings(metrics({ integrated_lufs: lufs }), target);

  it('warns when integrated LUFS is outside target ± tolerance, not on the edge', () => {
    expect(at(-13.5, { lufs: -14, lufsTolerance: 0.5 })).toEqual([]);
    expect(at(-14.5, { lufs: -14, lufsTolerance: 0.5 })).toEqual([]);
    const [finding] = at(-13.4, { lufs: -14, lufsTolerance: 0.5 });
    expect(finding).toMatchObject({ severity: 'warning', area: 'loudness' });
    expect(finding?.evidence).toContain('-13.4 LUFS');
    expect(finding?.evidence).toContain('-14');
  });

  it('is silent without a LUFS target or without a measurement', () => {
    expect(at(-5, {})).toEqual([]);
    expect(at(null, { lufs: -14 })).toEqual([]);
  });

  it('defines the delivery targets', () => {
    expect(
      Object.fromEntries(Object.entries(DELIVERY_TARGETS).map(([k, v]) => [k, v.lufs])),
    ).toEqual({ streaming: -14, apple: -16, ebu_r128: -23, atsc_a85: -24 });
  });
});

describe('null test', () => {
  it('reports a comparison that cannot be trusted as info, and the result in the report', () => {
    const nullTest = {
      ok: true as const,
      file_a: 'a.wav',
      file_b: 'b.wav',
      offset_samples: 0,
      sample_rate_a: 44100,
      sample_rate_b: 48000,
      sample_rate_differs: true,
      length_a_samples: 10,
      length_b_samples: 10,
      length_differs: false,
      channels_differ: false,
      compared_samples: 0,
      gain_db: null,
      residual_dbfs: null,
      residual_peak_dbfs: null,
    };
    const report = buildMixReport({ nullTests: [nullTest] });
    expect(report.nullTests).toEqual([nullTest]);
    expect(report.findings).toMatchObject([
      { severity: 'info', area: 'format', where: { file: 'a.wav' } },
    ]);
  });
});

describe('report shape', () => {
  it('sorts by severity and counts them', () => {
    const report = buildMixReport({
      analyses: [
        {
          file: FILE,
          analysis: metrics({ true_peak_dbtp: -0.5, clipped_samples: 4 }),
        },
      ],
      audit: audit([track({ devices: [device({ isOn: false })] })]),
    });
    expect(report.findings.map((finding) => finding.severity)).toEqual([
      'error',
      'warning',
      'info',
    ]);
    expect(report.counts).toEqual({ error: 1, warning: 1, info: 1 });
  });

  it('gives every finding a unique, stable id', () => {
    const input = {
      analyses: [{ file: FILE, analysis: metrics({ clipped_samples: 4, stereo_correlation: -1 }) }],
    };
    const first = ids(buildMixReport(input).findings);
    expect(first).toEqual(ids(buildMixReport(input).findings));
    expect(new Set(first).size).toBe(first.length);
  });

  it('carries the set name and timestamp it was given', () => {
    const report = buildMixReport({ setName: 'Song', generatedAt: '2026-01-02T03:04:05.000Z' });
    expect(report).toMatchObject({ setName: 'Song', generatedAt: '2026-01-02T03:04:05.000Z' });
  });
});

describe('diffReports', () => {
  const peak = (value: number | null, extra: Partial<AudioMetrics> = {}) =>
    buildMixReport({
      analyses: [{ file: FILE, analysis: metrics({ true_peak_dbtp: value, ...extra }) }],
    });

  it('lists new, resolved and worsened findings', () => {
    const previous = buildMixReport({
      analyses: [
        { file: FILE, analysis: metrics({ true_peak_dbtp: -0.5, stereo_correlation: 0.1 }) },
      ],
    });
    const current = buildMixReport({
      analyses: [{ file: FILE, analysis: metrics({ true_peak_dbtp: 0.5, clipped_samples: 3 }) }],
    });
    const changes = diffReports(current, previous);
    expect(changes.new.map((finding) => finding.id)).toEqual([`clipping:clipped:${FILE}`]);
    expect(changes.resolved.map((finding) => finding.id)).toEqual([`phase:correlation:${FILE}`]);
    expect(changes.worsened).toHaveLength(1);
    expect(changes.worsened[0]?.before.evidence).toContain('-0.5');
    expect(changes.worsened[0]?.after.evidence).toContain('0.5 dBTP');
  });

  it('counts a severity increase as worsened', () => {
    const changes = diffReports(
      buildMixReport({
        analyses: [{ file: FILE, analysis: metrics({ stereo_correlation: 0.2 }) }],
      }),
      buildMixReport({
        analyses: [{ file: FILE, analysis: metrics({ stereo_correlation: -0.2 }) }],
      }),
    );
    expect(changes.worsened).toEqual([]);
    const reverse = diffReports(
      buildMixReport({
        analyses: [{ file: FILE, analysis: metrics({ stereo_correlation: -0.2 }) }],
      }),
      buildMixReport({
        analyses: [{ file: FILE, analysis: metrics({ stereo_correlation: 0.2 }) }],
      }),
    );
    expect(reverse.worsened).toHaveLength(1);
    expect(reverse.worsened[0]?.before.severity).toBe('warning');
    expect(reverse.worsened[0]?.after.severity).toBe('error');
  });

  it('does not count a smaller magnitude or an unchanged finding as worsened', () => {
    const changes = diffReports(peak(-0.2), peak(-0.5));
    expect(changes.worsened).toHaveLength(1);
    expect(diffReports(peak(-0.5), peak(-0.2)).worsened).toEqual([]);
    expect(diffReports(peak(-0.5), peak(-0.5))).toEqual({ new: [], resolved: [], worsened: [] });
  });

  it('attaches the changes to the report when a previous one is given', () => {
    const previous = peak(-0.5);
    const report = buildMixReport(
      { analyses: [{ file: FILE, analysis: metrics({ true_peak_dbtp: -3 }) }] },
      previous,
    );
    expect(report.changes?.resolved).toHaveLength(1);
    expect(report.changes?.new).toEqual([]);
  });
});

function probeResult(overrides: Partial<DeviceProbeResult> = {}): DeviceProbeResult {
  return {
    trackName: 'Drums',
    deviceIndex: 1,
    deviceName: 'Saturator',
    samples: { input: 100, output: 100 },
    inputRmsDb: -20,
    outputRmsDb: -18,
    gainDb: 2,
    inputClipped: 0,
    outputClipped: 0,
    clippedProduced: 0,
    inputTruePeakDb: -8,
    outputTruePeakDb: -6,
    maxTruePeakDb: -6,
    ...overrides,
  };
}

describe('probe rules', () => {
  const run = (...probes: DeviceProbeResult[]): Finding[] => buildMixReport({ probes }).findings;

  it('stays quiet for a device that adds up to 6 dB and does not clip', () => {
    expect(run(probeResult({ gainDb: 6 }))).toEqual([]);
    expect(run(probeResult({ gainDb: null }))).toEqual([]);
    expect(run(probeResult({ gainDb: -12 }))).toEqual([]);
  });

  it('warns when a device adds more than 6 dB, with the levels as evidence', () => {
    const [finding, ...rest] = run(
      probeResult({ gainDb: 6.5, inputRmsDb: -24, outputRmsDb: -17.5 }),
    );
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({
      id: 'gain:probe-gain:Drums:1:Saturator',
      severity: 'warning',
      area: 'gain',
      where: { track: 'Drums', device: 'Saturator' },
    });
    expect(finding?.evidence).toBe(
      'Saturator adds 6.5 dB of RMS level (-24 dBFS in, -17.5 dBFS out)',
    );
    expect(finding?.magnitude).toBeCloseTo(0.5);
  });

  it('errors when the output clips while the input does not', () => {
    const [finding, ...rest] = run(probeResult({ outputClipped: 12, clippedProduced: 12 }));
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({
      id: 'clipping:probe-clip:Drums:1:Saturator',
      severity: 'error',
      area: 'clipping',
      where: { track: 'Drums', device: 'Saturator' },
      magnitude: 12,
    });
    expect(finding?.evidence).toBe(
      '12 clipped samples at the output of Saturator while its input has none',
    );
  });

  it('does not blame a device whose input already clips', () => {
    expect(run(probeResult({ inputClipped: 3, outputClipped: 20, clippedProduced: 17 }))).toEqual(
      [],
    );
  });

  it('reports both findings, and they diff against a previous report by id', () => {
    const bad = probeResult({ gainDb: 9, outputClipped: 1, clippedProduced: 1 });
    const first = buildMixReport({ probes: [bad] });
    expect(ids(first.findings).sort()).toEqual([
      'clipping:probe-clip:Drums:1:Saturator',
      'gain:probe-gain:Drums:1:Saturator',
    ]);
    const second = buildMixReport({ probes: [probeResult({ gainDb: 12 })] }, first);
    expect(second.changes?.resolved.map((f) => f.id)).toEqual([
      'clipping:probe-clip:Drums:1:Saturator',
    ]);
    expect(second.changes?.worsened.map((w) => w.after.id)).toEqual([
      'gain:probe-gain:Drums:1:Saturator',
    ]);
  });

  it('records the probe count in sources', () => {
    expect(
      buildMixReport({ probes: [probeResult(), probeResult({ deviceIndex: 2 })] }).sources,
    ).toMatchObject({ probes: 2 });
    expect(buildMixReport({}).sources).toEqual({ audit: false, files: [] });
  });
});

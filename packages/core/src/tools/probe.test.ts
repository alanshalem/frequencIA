import { describe, expect, it } from 'vitest';

import { PROBE_DEVICE_NAME, type ProbeSample } from '../domain/probe.js';
import { buildMixReport } from '../domain/report.js';
import { FakeProbeSession } from '../testing/fake-probe.js';
import { FakeAbletonGateway } from '../testing/fake-gateway.js';
import { COMPACT_EXCLUDED, createProducerRegistry } from './index.js';
import type { ToolContext, ToolOutcome } from './tool.js';

const registry = createProducerRegistry();

interface Setup {
  gateway?: FakeAbletonGateway;
  probe?: FakeProbeSession;
  seed?: number;
}

function playing(devices: string[] = ['Utility', 'Reverb']): FakeAbletonGateway {
  const gateway = new FakeAbletonGateway({ tracks: [{ name: 'Drums', devices }] });
  gateway.isPlaying = true;
  return gateway;
}

async function run(name: string, input: unknown, setup: Setup = {}): Promise<ToolOutcome> {
  const context: ToolContext = {
    gateway: setup.gateway ?? playing(),
    newSeed: () => setup.seed ?? 1,
    ...(setup.probe === undefined ? {} : { probe: setup.probe }),
    sleep: () => Promise.resolve(),
  };
  const tool = registry.get(name);
  if (tool === undefined) throw new Error(`${name} is not registered`);
  return tool.execute(context, input);
}

function failure(outcome: ToolOutcome): { code: string; message: string } {
  if (outcome.ok) throw new Error(`expected an error, got ${JSON.stringify(outcome.output)}`);
  return outcome.error;
}

interface ChainOutput {
  track_name: string;
  port: number;
  devices: {
    device_index: number;
    device_name: string;
    gain_db: number | null;
    clipped_produced: number;
    max_true_peak_db: number;
    input_clipped: number;
    output_clipped: number;
    samples: { input: number; output: number };
  }[];
  notes: string[];
}

function success(outcome: ToolOutcome): ChainOutput {
  if (!outcome.ok)
    throw new Error(`expected ok, got ${outcome.error.code}: ${outcome.error.message}`);
  return outcome.output as ChainOutput;
}

/** Lee el probe_id que la herramienta le puso a cada sonda del track 0 (en orden de cadena). */
async function probeIds(gateway: FakeAbletonGateway): Promise<number[]> {
  const track = await gateway.getTrack(0);
  const ids: number[] = [];
  for (const device of track.devices) {
    if (device.name !== PROBE_DEVICE_NAME) continue;
    const detail = await gateway.getDeviceParameters(0, device.index);
    ids.push(detail.parameters.find((parameter) => parameter.name === 'probe_id')?.value ?? -1);
  }
  return ids;
}

type Levels = Partial<ProbeSample>;
const sample = (probeId: number, levels: Levels = {}): ProbeSample => ({
  probeId,
  peakDb: -6,
  rmsDb: -20,
  truePeakDb: -5,
  clipped: 0,
  correlation: 1,
  ...levels,
});

/** Una sonda que reporta `levels[i]` (varias veces) para la sonda i de la cadena. */
function probeReporting(
  gateway: FakeAbletonGateway,
  levels: Levels[],
  times = 3,
): FakeProbeSession {
  return new FakeProbeSession(async () => {
    const ids = await probeIds(gateway);
    return ids.flatMap((id, i) => Array.from({ length: times }, () => sample(id, levels[i])));
  });
}

async function chainNames(gateway: FakeAbletonGateway): Promise<string[]> {
  return (await gateway.getTrack(0)).devices.map((device) => device.name);
}

describe('probe tools registration', () => {
  it('registers probe_chain (mutating, not destructive) and remove_probes (destructive)', () => {
    expect(registry.get('probe_chain')).toMatchObject({ destructive: false, mutates: true });
    expect(registry.get('remove_probes')).toMatchObject({ destructive: true, mutates: true });
    expect(COMPACT_EXCLUDED.has('probe_chain')).toBe(true);
    expect(COMPACT_EXCLUDED.has('remove_probes')).toBe(true);
  });
});

describe('probe_chain', () => {
  it('inserts a probe before and after every device and measures each one', async () => {
    const gateway = playing(['Utility', 'Reverb']);
    const probe = probeReporting(gateway, [
      { rmsDb: -20, truePeakDb: -9 },
      { rmsDb: -18, truePeakDb: -7 },
      { rmsDb: -9, truePeakDb: -1 },
    ]);
    const result = success(
      await run('probe_chain', { track_index: 0, seconds: 5 }, { gateway, probe }),
    );
    expect(await chainNames(gateway)).toEqual([
      PROBE_DEVICE_NAME,
      'Utility',
      PROBE_DEVICE_NAME,
      'Reverb',
      PROBE_DEVICE_NAME,
    ]);
    expect(probe.collected).toEqual([5]);
    expect(result.port).toBe(probe.port);
    expect(result.devices.map((d) => [d.device_index, d.device_name, d.gain_db])).toEqual([
      [0, 'Utility', 2],
      [1, 'Reverb', 9],
    ]);
    expect(result.devices[1]).toMatchObject({
      max_true_peak_db: -1,
      samples: { input: 3, output: 3 },
    });
  });

  it('keeps probe ids inside the 0..255 range Live gives Max for Live int parameters', async () => {
    const gateway = playing(['Utility', 'EQ Eight', 'Compressor']);
    const probe = probeReporting(gateway, [{}, {}, {}, {}]);
    const outcome = await run('probe_chain', { track_index: 0 }, { gateway, probe, seed: 987_654 });
    success(outcome);
    const ids = await probeIds(gateway);
    expect(new Set(ids).size).toBe(4);
    for (const id of ids) expect(id).toBeGreaterThanOrEqual(0);
    for (const id of ids) expect(id).toBeLessThanOrEqual(255);
  });

  it('sets distinct probe ids and the listener port on every probe', async () => {
    const gateway = playing(['Utility']);
    const probe = probeReporting(gateway, [{}, {}]);
    await run('probe_chain', { track_index: 0 }, { gateway, probe });
    const ids = await probeIds(gateway);
    expect(new Set(ids).size).toBe(2);
    const detail = await gateway.getDeviceParameters(0, 0);
    expect(detail.parameters.find((p) => p.name === 'port')?.value).toBe(probe.port);
  });

  it('reports clipping produced by a device: output clips while the input does not', async () => {
    const gateway = playing(['Utility', 'Reverb']);
    const probe = probeReporting(gateway, [{}, {}, { clipped: 4 }]);
    const result = success(await run('probe_chain', { track_index: 0 }, { gateway, probe }));
    expect(result.devices[0]).toMatchObject({ clipped_produced: 0 });
    expect(result.devices[1]).toMatchObject({
      input_clipped: 0,
      output_clipped: 12,
      clipped_produced: 12,
    });
  });

  it('counts only the clipping beyond what the input already had', async () => {
    const gateway = playing(['Utility']);
    const probe = probeReporting(gateway, [{ clipped: 2 }, { clipped: 5 }]);
    const [device] = success(
      await run('probe_chain', { track_index: 0 }, { gateway, probe }),
    ).devices;
    expect(device).toMatchObject({ input_clipped: 6, output_clipped: 15, clipped_produced: 9 });
  });

  it('averages RMS in power, not in dB, and takes the max true peak', async () => {
    const gateway = playing(['Utility']);
    const read = async (): Promise<ProbeSample[]> => {
      const [inId, outId] = await probeIds(gateway);
      return [
        sample(inId ?? 0, { rmsDb: -10 }),
        sample(inId ?? 0, { rmsDb: -120 }),
        sample(outId ?? 0, { rmsDb: -10, truePeakDb: -3 }),
        sample(outId ?? 0, { rmsDb: -10, truePeakDb: -2 }),
      ];
    };
    const [device] = success(
      await run('probe_chain', { track_index: 0 }, { gateway, probe: new FakeProbeSession(read) }),
    ).devices;
    // Entrada: media de potencia de -10 dB y silencio = -13.01 dB; salida: -10 dB.
    expect(device?.gain_db).toBeCloseTo(3.01, 1);
    expect(device?.max_true_peak_db).toBe(-2);
  });

  it('gives gain null and a note when the input has no signal', async () => {
    const gateway = playing(['Utility']);
    const probe = probeReporting(gateway, [{ rmsDb: -120 }, { rmsDb: -120 }]);
    const result = success(await run('probe_chain', { track_index: 0 }, { gateway, probe }));
    expect(result.devices[0]?.gain_db).toBeNull();
    expect(result.notes.join(' ')).toMatch(/no signal/i);
  });

  it('notes the devices that never reported', async () => {
    const gateway = playing(['Utility', 'Reverb']);
    const probe = new FakeProbeSession(() => []);
    const result = success(await run('probe_chain', { track_index: 0 }, { gateway, probe }));
    expect(result.devices.map((d) => d.gain_db)).toEqual([null, null]);
    expect(result.notes.join(' ')).toMatch(/no messages/i);
  });

  it('asks the user to press play, and does not touch the set, when Live is stopped', async () => {
    const gateway = playing();
    gateway.isPlaying = false;
    const probe = new FakeProbeSession();
    const error = failure(await run('probe_chain', { track_index: 0 }, { gateway, probe }));
    expect(error.code).toBe('NOT_PLAYING');
    expect(error.message).toMatch(/press play/i);
    expect(await chainNames(gateway)).toEqual(['Utility', 'Reverb']);
    expect(gateway.calls).not.toContain('loadBrowserItem');
  });

  it('fails with PROBE_UNAVAILABLE without a listener', async () => {
    const error = failure(await run('probe_chain', { track_index: 0 }));
    expect(error.code).toBe('PROBE_UNAVAILABLE');
  });

  it('explains how to install the device when the browser has no probe, leaving the set alone', async () => {
    const gateway = playing();
    gateway.hideBrowserItem(PROBE_DEVICE_NAME);
    const error = failure(
      await run('probe_chain', { track_index: 0 }, { gateway, probe: new FakeProbeSession() }),
    );
    expect(error.code).toBe('PROBE_NOT_INSTALLED');
    expect(error.message).toContain('pnpm remote:install');
    expect(await chainNames(gateway)).toEqual(['Utility', 'Reverb']);
  });

  it('fails on an empty track and on a track that does not exist', async () => {
    expect(
      failure(
        await run(
          'probe_chain',
          { track_index: 0 },
          { gateway: playing([]), probe: new FakeProbeSession() },
        ),
      ).code,
    ).toBe('NO_DEVICES');
    expect(
      failure(
        await run(
          'probe_chain',
          { track_index: 5 },
          { gateway: playing(), probe: new FakeProbeSession() },
        ),
      ).code,
    ).toBe('NOT_FOUND');
  });

  it.each([{ seconds: 0 }, { seconds: 61 }, { track_index: -1 }])(
    'rejects invalid input %j',
    async (bad) => {
      const error = failure(
        await run('probe_chain', { track_index: 0, ...bad }, { probe: new FakeProbeSession() }),
      );
      expect(error.code).toBe('INVALID_INPUT');
    },
  );

  it('removes the probes it inserted and reports PROBE_PLACEMENT when Live cannot place them', async () => {
    const gateway = playing(['Utility', 'Reverb']);
    gateway.cannotMoveDevices = true;
    const error = failure(
      await run('probe_chain', { track_index: 0 }, { gateway, probe: new FakeProbeSession() }),
    );
    expect(error.code).toBe('PROBE_PLACEMENT');
    expect(await chainNames(gateway)).toEqual(['Utility', 'Reverb']);
  });

  it('removes its probes when the listener cannot start', async () => {
    const gateway = playing();
    const probe = new FakeProbeSession(() => [], { failWith: new Error('EADDRINUSE') });
    const error = failure(await run('probe_chain', { track_index: 0 }, { gateway, probe }));
    expect(error.code).toBe('PROBE_UNAVAILABLE');
    expect(error.message).toContain('EADDRINUSE');
    expect(await chainNames(gateway)).toEqual(['Utility', 'Reverb']);
  });

  it('replaces probes left by a previous run instead of stacking them', async () => {
    const gateway = playing(['Utility']);
    const probe = probeReporting(gateway, [{}, {}]);
    await run('probe_chain', { track_index: 0 }, { gateway, probe });
    await run('probe_chain', { track_index: 0 }, { gateway, probe });
    expect(await chainNames(gateway)).toEqual([PROBE_DEVICE_NAME, 'Utility', PROBE_DEVICE_NAME]);
  });

  it('never throws when the gateway fails midway', async () => {
    const gateway = playing();
    gateway.failNext('loadBrowserItem', 'CONNECTION', 'Live went away');
    const error = failure(
      await run('probe_chain', { track_index: 0 }, { gateway, probe: new FakeProbeSession() }),
    );
    expect(error.code).toBe('CONNECTION');
    expect(await chainNames(gateway)).toEqual(['Utility', 'Reverb']);
  });

  it('feeds mix_report rules through the optional probes input', async () => {
    const gateway = playing(['Utility']);
    const probe = probeReporting(gateway, [{ rmsDb: -30 }, { rmsDb: -20, clipped: 1 }]);
    const result = success(await run('probe_chain', { track_index: 0 }, { gateway, probe }));
    const outcome = await run('mix_report', { probes: result.devices });
    if (!outcome.ok) throw new Error(outcome.error.message);
    const report = (outcome.output as { report: ReturnType<typeof buildMixReport> }).report;
    expect(report.findings.map((finding) => finding.id).sort()).toEqual([
      'clipping:probe-clip:Drums:0:Utility',
      'gain:probe-gain:Drums:0:Utility',
    ]);
  });
});

describe('remove_probes', () => {
  it('deletes every probe on every track, return and master, and nothing else', async () => {
    const gateway = playing(['Utility']);
    await gateway.createReturnTrack({});
    await gateway.insertDevice(0, 'Utility');
    await loadProbe(gateway, 0);
    await loadProbe(gateway, 0);
    await loadProbe(gateway, { returnIndex: 0 });
    await loadProbe(gateway, { master: true });
    const outcome = await run('remove_probes', {}, { gateway });
    if (!outcome.ok) throw new Error(outcome.error.message);
    expect(outcome.output).toMatchObject({ removed: 4 });
    expect(await chainNames(gateway)).toEqual(['Utility', 'Utility']);
  });

  it('can be limited to one track', async () => {
    const gateway = playing(['Utility']);
    await loadProbe(gateway, 0);
    const outcome = await run('remove_probes', { track_index: 0 }, { gateway });
    expect(outcome).toMatchObject({ ok: true, output: { removed: 1 } });
    expect(await chainNames(gateway)).toEqual(['Utility']);
  });

  it('reports zero when there is nothing to remove', async () => {
    expect(await run('remove_probes', {}, { gateway: playing() })).toMatchObject({
      ok: true,
      output: { removed: 0 },
    });
  });
});

async function loadProbe(
  gateway: FakeAbletonGateway,
  host: number | { returnIndex: number } | { master: true },
): Promise<void> {
  // El fake solo carga items del browser en tracks; para return y master se inserta por nombre.
  if (typeof host === 'number') {
    const found = await gateway.searchBrowser(PROBE_DEVICE_NAME);
    await gateway.loadBrowserItem(host, found.items[0]?.uri ?? '');
  } else {
    await gateway.insertDevice(host, PROBE_DEVICE_NAME);
  }
}

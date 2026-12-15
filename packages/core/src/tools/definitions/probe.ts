import { z } from 'zod';

import type { AbletonGateway } from '../../domain/ports.js';
import type { DeviceHost } from '../../domain/model.js';
import {
  PROBE_DEVICE_NAME,
  PROBE_SILENCE_DB,
  type DeviceProbeResult,
  type ProbeSample,
} from '../../domain/probe.js';
import { defineTool, ToolFailure, type ToolContext } from '../tool.js';
import { trackIndex } from '../inputs.js';

const MAX_DEVICES = 32;
/** Por debajo de esto la entrada no tiene señal: no hay ganancia que calcular. */
const NO_SIGNAL_BELOW_DB = -90;
const BROWSER_RETRIES = 5;

const round = (value: number): number => Math.round(value * 100) / 100;

/** Promedio de potencia (no de dB): un -120 de silencio no arrastra a los demás. */
function meanRmsDb(samples: readonly ProbeSample[]): number {
  if (samples.length === 0) return PROBE_SILENCE_DB;
  const power = samples.reduce((sum, sample) => sum + 10 ** (sample.rmsDb / 10), 0);
  return round(10 * Math.log10(Math.max(power / samples.length, 1e-12)));
}

const sum = (samples: readonly ProbeSample[], pick: (sample: ProbeSample) => number): number =>
  samples.reduce((total, sample) => total + pick(sample), 0);

const maxTruePeak = (samples: readonly ProbeSample[]): number =>
  samples.length === 0
    ? PROBE_SILENCE_DB
    : round(Math.max(...samples.map((sample) => sample.truePeakDb)));

/** Salida de probe_chain por device; mix_report la acepta tal cual en `probes`. */
export const probeResultSchema = z.object({
  track_name: z.string(),
  device_index: z.number().int().min(0),
  device_name: z.string(),
  samples: z.object({ input: z.number().int().min(0), output: z.number().int().min(0) }),
  input_rms_db: z.number(),
  output_rms_db: z.number(),
  gain_db: z.number().nullable(),
  input_clipped: z.number().int().min(0),
  output_clipped: z.number().int().min(0),
  clipped_produced: z.number().int().min(0),
  input_true_peak_db: z.number(),
  output_true_peak_db: z.number(),
  max_true_peak_db: z.number(),
});
type ProbeResultWire = z.output<typeof probeResultSchema>;

export function probeResultFromWire(wire: ProbeResultWire): DeviceProbeResult {
  return {
    trackName: wire.track_name,
    deviceIndex: wire.device_index,
    deviceName: wire.device_name,
    samples: wire.samples,
    inputRmsDb: wire.input_rms_db,
    outputRmsDb: wire.output_rms_db,
    gainDb: wire.gain_db,
    inputClipped: wire.input_clipped,
    outputClipped: wire.output_clipped,
    clippedProduced: wire.clipped_produced,
    inputTruePeakDb: wire.input_true_peak_db,
    outputTruePeakDb: wire.output_true_peak_db,
    maxTruePeakDb: wire.max_true_peak_db,
  };
}

/** Tiempo para que Max termine de cargar las sondas antes de tocarlas o borrarlas. */
export const PROBE_SETTLE_MS = 1500;

/** Live limita los parámetros enteros de Max for Live a 0..255. */
const MAX_PROBE_ID = 255;

const settle = (ctx: { sleep?: (ms: number) => Promise<void> }): Promise<void> =>
  (ctx.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))))(
    PROBE_SETTLE_MS,
  );

const isProbe = (device: { name: string }): boolean => device.name === PROBE_DEVICE_NAME;

/** Borra las sondas de un track (de atrás para adelante, así los índices no se corren). */
async function removeProbesFromTrack(gateway: AbletonGateway, index: number): Promise<number> {
  const track = await gateway.getTrack(index);
  const probes = track.devices.filter(isProbe).map((device) => device.index);
  for (const deviceIndex of probes.reverse()) await gateway.deleteDevice(index, deviceIndex);
  return probes.length;
}

/** Mejor esfuerzo: nunca tapa el error original. */
async function cleanUp(gateway: AbletonGateway, index: number): Promise<void> {
  try {
    await removeProbesFromTrack(gateway, index);
  } catch {
    // El error que se informa es el original; el usuario puede correr remove_probes.
  }
}

async function findProbeItem(ctx: ToolContext): Promise<string> {
  const sleep =
    ctx.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 0; attempt < BROWSER_RETRIES; attempt += 1) {
    const found = await ctx.gateway.searchBrowser(PROBE_DEVICE_NAME, { limit: 10 });
    const item = found.items.find((candidate) => candidate.name.startsWith(PROBE_DEVICE_NAME));
    if (item !== undefined) return item.uri;
    // El índice del browser se arma de a poco: esperar un rato antes de darlo por ausente.
    if (found.complete) break;
    await sleep(1000);
  }
  throw new ToolFailure(
    'PROBE_NOT_INSTALLED',
    `"${PROBE_DEVICE_NAME}" is not in Live's browser. Run \`pnpm remote:install\` (it copies the Max for Live ` +
      'device into the User Library under Presets/Audio Effects/Max Audio Effect), make sure the ' +
      'User Library is configured in Live (Settings → Library) and that this Live edition has ' +
      'Max for Live (Suite or the add-on), then try again.',
  );
}

export const probeChain = defineTool({
  name: 'probe_chain',
  description:
    'Measure what each device of ONE track does to the signal, with Max for Live probes ' +
    `("${PROBE_DEVICE_NAME}") inserted before and after every device. Needs Live PLAYING audio ` +
    'through the track (otherwise it asks the user to press play) and Max for Live. Listens for ' +
    '`seconds`, then reports per device: RMS gain in→out (dB), clipped samples the device adds ' +
    '(its output clips while its input does not) and the max true peak (approximate). The probes ' +
    'stay in the set (one undo step each): call remove_probes when done. Pass the returned ' +
    '`devices` as `probes` of mix_report to get findings.',
  inputSchema: z.object({
    track_index: trackIndex,
    seconds: z
      .number()
      .min(1)
      .max(60)
      .default(10)
      .describe('How long to listen while the set plays (1-60, default 10)'),
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    const { gateway } = ctx;
    if (ctx.probe === undefined) {
      throw new ToolFailure(
        'PROBE_UNAVAILABLE',
        'The probe listener is not configured in this environment, so probe_chain cannot run.',
      );
    }
    const probe = ctx.probe;
    if (!(await gateway.getSessionInfo()).isPlaying) {
      throw new ToolFailure(
        'NOT_PLAYING',
        'Live is stopped: the probes only measure while audio plays. Ask the user to press play ' +
          '(on a section that sounds through this track) and call probe_chain again.',
      );
    }
    const index = input.track_index;
    const before = await gateway.getTrack(index);
    const existing = before.devices.filter(isProbe).length;
    // El índice que se informa cuenta solo los devices del usuario, sin las sondas.
    const devices = before.devices
      .filter((device) => !isProbe(device))
      .map((device, position) => ({ index: position, name: device.name }));
    if (devices.length === 0) {
      throw new ToolFailure('NO_DEVICES', `track ${String(index)} has no devices to measure`);
    }
    if (devices.length > MAX_DEVICES) {
      throw new ToolFailure(
        'TOO_MANY_DEVICES',
        `track ${String(index)} has ${String(devices.length)} devices; probe_chain handles up to ${String(MAX_DEVICES)}`,
      );
    }

    const uri = await findProbeItem(ctx);
    let port: number;
    try {
      port = await probe.ensureListening();
    } catch (error) {
      throw new ToolFailure(
        'PROBE_UNAVAILABLE',
        `Could not open the probe listener: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    try {
      if (existing > 0) await removeProbesFromTrack(gateway, index);
      // N devices → N+1 probes: la sonda i mide la entrada del device i y la salida del i-1.
      // Se insertan de atrás para adelante para que los índices de los devices no se corran.
      for (let position = devices.length; position >= 0; position -= 1) {
        const loaded = await gateway.loadBrowserItem(index, uri, { deviceIndex: position });
        if (loaded.deviceIndex !== undefined && loaded.deviceIndex !== position) {
          throw new ToolFailure(
            'PROBE_PLACEMENT',
            `Live put the probe at position ${String(loaded.deviceIndex)} instead of ${String(position)} ` +
              '(this Live version cannot move devices on load). The probes were removed; nothing was measured.',
          );
        }
      }
      // Max carga y compila cada sonda de forma asíncrona: tocarla antes puede tirar Live (12.4.16).
      await settle(ctx);
      const chain = (await gateway.getTrack(index)).devices;
      const expected = devices.flatMap((device) => [PROBE_DEVICE_NAME, device.name]);
      expected.push(PROBE_DEVICE_NAME);
      if (chain.map((device) => device.name).join('\n') !== expected.join('\n')) {
        throw new ToolFailure(
          'PROBE_PLACEMENT',
          `The probes did not end up around every device (chain: ${chain.map((d) => d.name).join(' → ')}). ` +
            'The probes were removed; nothing was measured.',
        );
      }

      // probe_id es un int de Max for Live: Live lo limita a 0..255. Ids base..base+N, con base >= 1.
      const room = MAX_PROBE_ID - devices.length;
      const base = 1 + (Math.abs(Math.trunc(ctx.newSeed())) % room);
      for (let k = 0; k <= devices.length; k += 1) {
        await gateway.setDeviceParameters(index, 2 * k, [
          { parameter: ['probe_id'], value: { value: base + k } },
          { parameter: ['port'], value: { value: port } },
        ]);
      }

      const samples = await probe.collect(input.seconds);
      return aggregate({ trackName: before.name, base, port, devices, samples });
    } catch (error) {
      await settle(ctx);
      await cleanUp(gateway, index);
      throw error;
    }
  },
});

function aggregate(args: {
  trackName: string;
  base: number;
  port: number;
  devices: { index: number; name: string }[];
  samples: readonly ProbeSample[];
}): { track_name: string; port: number; devices: ProbeResultWire[]; notes: string[] } {
  const byId = new Map<number, ProbeSample[]>();
  for (const sample of args.samples) {
    byId.set(sample.probeId, [...(byId.get(sample.probeId) ?? []), sample]);
  }
  const notes: string[] = [];
  const results = args.devices.map((device, i): ProbeResultWire => {
    const input = byId.get(args.base + i) ?? [];
    const output = byId.get(args.base + i + 1) ?? [];
    const inputRms = meanRmsDb(input);
    const outputRms = meanRmsDb(output);
    const inputClipped = sum(input, (sample) => sample.clipped);
    const outputClipped = sum(output, (sample) => sample.clipped);
    let gain: number | null = null;
    if (input.length === 0 || output.length === 0) {
      notes.push(
        `${device.name}: no messages from the ${input.length === 0 ? 'input' : 'output'} probe` +
          `${input.length === 0 && output.length === 0 ? 's' : ''}. Check that audio plays through the track, ` +
          `that Max for Live is running and that nothing blocks UDP on 127.0.0.1:${String(args.port)}.`,
      );
    } else if (inputRms < NO_SIGNAL_BELOW_DB) {
      notes.push(
        `${device.name}: no signal at its input during the measurement, gain not computed.`,
      );
    } else {
      gain = round(outputRms - inputRms);
    }
    return {
      track_name: args.trackName,
      device_index: device.index,
      device_name: device.name,
      samples: { input: input.length, output: output.length },
      input_rms_db: inputRms,
      output_rms_db: outputRms,
      gain_db: gain,
      input_clipped: inputClipped,
      output_clipped: outputClipped,
      // Lo que el device agrega: todo lo que clipea la salida si la entrada no clipea; si la
      // entrada ya clipeaba, solo el exceso.
      clipped_produced:
        inputClipped === 0 ? outputClipped : Math.max(0, outputClipped - inputClipped),
      input_true_peak_db: maxTruePeak(input),
      output_true_peak_db: maxTruePeak(output),
      max_true_peak_db: maxTruePeak(output),
    };
  });
  return { track_name: args.trackName, port: args.port, devices: results, notes };
}

export const removeProbes = defineTool({
  name: 'remove_probes',
  description:
    `Delete every "${PROBE_DEVICE_NAME}" device (the Max for Live probes inserted by probe_chain) ` +
    'from all tracks, returns and the master, or only from one track. Leaves every other device alone.',
  inputSchema: z.object({
    track_index: trackIndex.optional().describe('Only this track (default: the whole set)'),
  }),
  destructive: true,
  mutates: true,
  handler: async (ctx, input) => {
    const audit = await ctx.gateway.getSessionAudit();
    interface HostEntry {
      host: DeviceHost;
      label: string;
      devices: readonly { index: number; name: string }[];
    }
    const hosts: HostEntry[] = audit.tracks
      .filter((track) => input.track_index === undefined || track.index === input.track_index)
      .map((track) => ({ host: track.index, label: track.name, devices: track.devices }));
    if (input.track_index === undefined) {
      hosts.push(
        ...audit.returns.map((track) => ({
          host: { returnIndex: track.index },
          label: track.name,
          devices: track.devices,
        })),
        { host: { master: true }, label: audit.master.name, devices: audit.master.devices },
      );
    }
    const where: { track: string; removed: number }[] = [];
    let removed = 0;
    for (const entry of hosts) {
      const probes = entry.devices.filter(isProbe).map((device) => device.index);
      for (const deviceIndex of probes.reverse()) {
        await ctx.gateway.deleteDevice(entry.host, deviceIndex);
      }
      if (probes.length > 0) where.push({ track: entry.label, removed: probes.length });
      removed += probes.length;
    }
    return { removed, where };
  },
});

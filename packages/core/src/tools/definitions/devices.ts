import { z } from 'zod';

import type { AbletonGateway } from '../../domain/ports.js';
import { GatewayError } from '../../domain/ports.js';
import type { BrowserCategory, BrowserItem, DeviceSummary } from '../../domain/model.js';
import { trackIndex } from '../inputs.js';
import { defineTool, ToolInputError } from '../tool.js';

// Nombres exactos de devices nativos de Live (los que acepta Track.insert_device).
export const NATIVE_INSTRUMENTS = [
  'Analog',
  'Collision',
  'Drift',
  'Drum Rack',
  'Electric',
  'Instrument Rack',
  'Meld',
  'Operator',
  'Sampler',
  'Simpler',
  'Tension',
  'Wavetable',
] as const;

export const NATIVE_AUDIO_EFFECTS = [
  'Auto Filter',
  'Auto Pan',
  'Beat Repeat',
  'Channel EQ',
  'Chorus-Ensemble',
  'Compressor',
  'Corpus',
  'Delay',
  'Drum Buss',
  'Dynamic Tube',
  'Echo',
  'EQ Eight',
  'EQ Three',
  'Erosion',
  'Filter Delay',
  'Gate',
  'Glue Compressor',
  'Grain Delay',
  'Hybrid Reverb',
  'Limiter',
  'Multiband Dynamics',
  'Overdrive',
  'Pedal',
  'Phaser-Flanger',
  'Redux',
  'Resonators',
  'Reverb',
  'Roar',
  'Saturator',
  'Spectral Resonator',
  'Spectral Time',
  'Utility',
  'Vinyl Distortion',
  'Vocoder',
] as const;

const MAX_CANDIDATES = 8;
const MAX_PARAMETERS = 40;
const PRESET_EXTENSION = /\.(adg|adv|aupreset|vstpreset|fxp)$/i;

const stem = (name: string): string => name.replace(PRESET_EXTENSION, '');
const deviceIndex = z.int().min(0).describe('Device position on the track (0 = first device)');

function nativeName(names: readonly string[], wanted: string): string | undefined {
  const normalized = wanted.trim().toLowerCase();
  return names.find((name) => name.toLowerCase() === normalized);
}

function listDevices(devices: DeviceSummary[]): { index: number; name: string }[] {
  return devices.map((device, index) => ({ index, name: device.name }));
}

async function loadFromBrowser(
  gateway: AbletonGateway,
  track: number,
  query: string,
  categories: BrowserCategory[],
): Promise<Record<string, unknown>> {
  const found: BrowserItem[] = [];
  let complete = true;
  for (const category of categories) {
    const results = await gateway.searchBrowser(query, { category, limit: MAX_CANDIDATES });
    found.push(...results.items);
    complete &&= results.complete;
  }
  const exact = found.filter(
    (item) => stem(item.name).toLowerCase() === query.trim().toLowerCase(),
  );
  const chosen = exact.length === 1 ? exact[0] : found.length === 1 ? found[0] : undefined;
  if (chosen !== undefined) {
    const loaded = await gateway.loadBrowserItem(track, chosen.uri);
    return {
      track_index: track,
      loaded: stem(loaded.loaded),
      devices: listDevices(loaded.devices),
    };
  }
  if (found.length === 0) {
    throw new ToolInputError(
      complete
        ? `nothing in the Live browser matches "${query}"; try another name (e.g. "909 Core Kit", "Operator")`
        : `nothing found yet for "${query}": Live is still indexing its browser, try again in a few seconds`,
    );
  }
  return {
    loaded: false,
    message: 'Several browser items match. Pick one and call load_browser_item with its uri.',
    candidates: found.slice(0, MAX_CANDIDATES).map((item) => ({
      name: stem(item.name),
      uri: item.uri,
      category: item.category,
      ...(item.path === '' ? {} : { folder: item.path }),
    })),
  };
}

async function insertNative(
  gateway: AbletonGateway,
  track: number,
  name: string,
  fallbackCategories: BrowserCategory[],
): Promise<Record<string, unknown>> {
  try {
    await gateway.insertDevice(track, name);
  } catch (error) {
    // Live 11 no tiene insert_device: se busca el device en el browser.
    if (error instanceof GatewayError && error.code === 'UNSUPPORTED') {
      return loadFromBrowser(gateway, track, name, fallbackCategories);
    }
    throw error;
  }
  const { tracks } = await gateway.getSessionInfo();
  return { track_index: track, loaded: name, devices: listDevices(tracks[track]?.devices ?? []) };
}

export const loadInstrument = defineTool({
  name: 'load_instrument',
  description:
    'Load an instrument, drum kit or sound preset onto a MIDI track so it makes sound. Native ' +
    `synths by name (${NATIVE_INSTRUMENTS.join(', ')}) or anything in the Live browser ` +
    '(e.g. "909 Core Kit", a preset name). Drum patterns need a drum kit (a Drum Rack preset).',
  inputSchema: z.object({ track_index: trackIndex, name: z.string().min(1).max(120) }),
  destructive: false,
  mutates: true,
  handler: (ctx, input) => {
    const native = nativeName(NATIVE_INSTRUMENTS, input.name);
    return native === undefined
      ? loadFromBrowser(ctx.gateway, input.track_index, input.name, [
          'drums',
          'sounds',
          'instruments',
        ])
      : insertNative(ctx.gateway, input.track_index, native, ['instruments']);
  },
});

export const loadAudioEffect = defineTool({
  name: 'load_audio_effect',
  description:
    'Add an audio effect at the end of a track chain. Native effects by name (e.g. Compressor, ' +
    'EQ Eight, Reverb, Delay, Auto Filter, Saturator, Utility) or an effect preset from the browser.',
  inputSchema: z.object({ track_index: trackIndex, name: z.string().min(1).max(120) }),
  destructive: false,
  mutates: true,
  handler: (ctx, input) => {
    const native = nativeName(NATIVE_AUDIO_EFFECTS, input.name);
    return native === undefined
      ? loadFromBrowser(ctx.gateway, input.track_index, input.name, ['audio_effects'])
      : insertNative(ctx.gateway, input.track_index, native, ['audio_effects']);
  },
});

export const searchBrowser = defineTool({
  name: 'search_browser',
  description: 'Search the Live browser for instruments, drum kits, sound presets or effects.',
  inputSchema: z.object({
    query: z.string().min(1).max(200),
    category: z
      .enum(['instruments', 'drums', 'sounds', 'audio_effects', 'midi_effects', 'user_library'])
      .optional(),
  }),
  destructive: false,
  mutates: false,
  handler: async (ctx, input) => {
    const results = await ctx.gateway.searchBrowser(input.query, {
      ...(input.category === undefined ? {} : { category: input.category }),
      limit: 15,
    });
    return {
      items: results.items.map((item) => ({
        name: stem(item.name),
        uri: item.uri,
        category: item.category,
        ...(item.path === '' ? {} : { folder: item.path }),
      })),
      ...(results.complete
        ? {}
        : { note: 'Live is still indexing its browser; more results may appear later' }),
    };
  },
});

export const loadBrowserItem = defineTool({
  name: 'load_browser_item',
  description:
    'Load a browser item (by the uri returned by search_browser or load_instrument) onto a track.',
  inputSchema: z.object({ track_index: trackIndex, uri: z.string().min(1).max(2000) }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    const loaded = await ctx.gateway.loadBrowserItem(input.track_index, input.uri);
    return {
      track_index: input.track_index,
      loaded: stem(loaded.loaded),
      devices: listDevices(loaded.devices),
    };
  },
});

// Abreviaturas de los nombres de Live ("Flt 1 Freq", "AEG1 Rel", "LP Reso"): el modelo busca
// con palabras completas ("filter", "release", "cutoff").
const ABBREVIATIONS: Record<string, string> = {
  flt: 'filter',
  lp: 'filter lowpass',
  hp: 'filter highpass',
  freq: 'frequency',
  cutoff: 'filter frequency',
  res: 'resonance',
  reso: 'resonance',
  env: 'envelope',
  amt: 'amount',
  osc: 'oscillator',
  att: 'attack',
  dec: 'decay',
  sus: 'sustain',
  rel: 'release',
  transp: 'transpose',
  vol: 'volume',
};

function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .flatMap((word) => {
      // "aeg1" → "aeg"; "rel" → "release".
      const bare = word.replace(/\d+$/, '');
      return (ABBREVIATIONS[bare] ?? bare).split(' ');
    })
    .filter((word) => word !== '');
}

/** El nombre del parámetro contiene la búsqueda, literal o con las abreviaturas expandidas. */
export function parameterMatches(name: string, query: string): boolean {
  if (name.toLowerCase().includes(query.trim().toLowerCase())) return true;
  const nameWords = words(name);
  const queryWords = words(query);
  return (
    queryWords.length > 0 &&
    queryWords.every((wanted) => nameWords.some((word) => word.startsWith(wanted)))
  );
}

export const getDeviceParameters = defineTool({
  name: 'get_device_parameters',
  description:
    'List the parameters of a device with their current value as Live shows it. Use filter to ' +
    'narrow big devices (e.g. filter "filter" or "attack").',
  inputSchema: z.object({
    track_index: trackIndex,
    device_index: deviceIndex,
    filter: z.string().max(60).optional().describe('Only parameters whose name contains this'),
  }),
  destructive: false,
  mutates: false,
  handler: async (ctx, input) => {
    const device = await ctx.gateway.getDeviceParameters(input.track_index, input.device_index);
    const filter = input.filter?.trim() ?? '';
    const matching = device.parameters.filter((parameter) =>
      parameterMatches(parameter.name, filter),
    );
    return {
      device: device.name,
      parameters: matching.slice(0, MAX_PARAMETERS).map((parameter) => ({
        index: parameter.index,
        name: parameter.name,
        value: parameter.display,
        ...(parameter.options === undefined ? {} : { options: parameter.options }),
        ...(parameter.isEnabled ? {} : { disabled: true }),
      })),
      ...(matching.length > MAX_PARAMETERS
        ? {
            truncated: `showing ${String(MAX_PARAMETERS)} of ${String(matching.length)}: use filter`,
          }
        : {}),
    };
  },
});

export const setDeviceParameter = defineTool({
  name: 'set_device_parameter',
  description:
    'Change a device parameter. parameter: its name or index. value: as text like Live shows it ' +
    '("800 Hz", "-6 dB", "30 %", "120 ms") or an option name ("Saw"); a number is the raw ' +
    'internal value. Third-party plugins only expose the parameters configured in Live.',
  inputSchema: z.object({
    track_index: trackIndex,
    device_index: deviceIndex,
    parameter: z.union([z.int().min(0), z.string().min(1).max(80)]),
    value: z.union([z.number(), z.string().min(1).max(60)]),
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    const device = await ctx.gateway.getDeviceParameters(input.track_index, input.device_index);
    const parameterIndex = resolveParameter(device.parameters, input.parameter);
    const change = await ctx.gateway.setDeviceParameter(
      input.track_index,
      input.device_index,
      parameterIndex,
      typeof input.value === 'number' ? { value: input.value } : { displayValue: input.value },
    );
    return {
      device: device.name,
      parameter: change.name,
      from: change.previousDisplay,
      to: change.display,
    };
  },
});

export function resolveParameter(
  parameters: { index: number; name: string }[],
  wanted: number | string,
): number {
  if (typeof wanted === 'number') return wanted;
  const normalized = wanted.trim().toLowerCase();
  const exact = parameters.find((parameter) => parameter.name.toLowerCase() === normalized);
  if (exact !== undefined) return exact.index;
  const partial = parameters.filter((parameter) => parameterMatches(parameter.name, normalized));
  const [only] = partial;
  if (partial.length === 1 && only !== undefined) return only.index;
  if (partial.length === 0) {
    throw new ToolInputError(
      `no parameter named "${wanted}"; call get_device_parameters to see the names` +
        ' (third-party plugins only expose the parameters configured in Live)',
    );
  }
  throw new ToolInputError(
    `"${wanted}" matches several parameters: ${partial.map((parameter) => parameter.name).join(', ')}`,
  );
}

export const setDeviceOn = defineTool({
  name: 'set_device_on',
  description: 'Turn a device on or off (bypass) without removing it.',
  inputSchema: z.object({ track_index: trackIndex, device_index: deviceIndex, on: z.boolean() }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => ({
    device_index: input.device_index,
    on: await ctx.gateway.setDeviceOn(input.track_index, input.device_index, input.on),
  }),
});

import type {
  ArrangementChanges,
  ArrangementLoop,
  ArrangementState,
  BrowserCategory,
  BrowserItem,
  BrowserResults,
  ClipDetail,
  ClipLoop,
  ClipNotes,
  ClipRef,
  CreatedArrangementClip,
  CreatedClip,
  DocumentView,
  CreatedTrack,
  DeviceDetail,
  DeviceHost,
  DeviceSummary,
  EnvelopePoint,
  EnvelopeWritten,
  InsertedDevice,
  MixerChanges,
  MixerState,
  MixerTarget,
  Note,
  ParameterChange,
  ParameterChanges,
  ParameterChangeSpec,
  ParameterRef,
  ParameterTarget,
  SessionInfo,
  TimeSignature,
  TrackDetail,
  TrackMeters,
  TrackType,
} from '../domain/model.js';
import {
  GatewayError,
  type AbletonGateway,
  type AuditTrack,
  type SessionAudit,
} from '../domain/ports.js';
import { PROBE_DEVICE_NAME } from '../domain/probe.js';
import LIVE_PARAMETERS from '../domain/sound/live-12.4.1-parameters.json' with { type: 'json' };

interface EnvelopeStep {
  start: number;
  length: number;
  value: number;
}

interface FakeClip {
  length: number;
  name: string;
  notes: Note[];
  isMidi: boolean;
  looping: boolean;
  loopStart: number;
  loopEnd: number;
  playing: boolean;
  /** Clave del parámetro (ver envelopeKey) → escalones escritos. */
  envelopes: Record<string, EnvelopeStep[]>;
}

/** Clip del Arrangement: un clip completo con su lugar en la línea de tiempo. */
interface FakeArrangementClip extends FakeClip {
  startTime: number;
  endTime: number;
  muted: boolean;
}

/** Escala del parámetro como dato (el undo usa structuredClone: nada de funciones). */
type Scale = 'switch' | 'freq' | 'db' | 'plain' | 'options' | 'pan' | 'percent' | 'time';

interface FakeParameter {
  name: string;
  value: number;
  min: number;
  max: number;
  scale: Scale;
  options?: string[];
}

interface FakeDevice {
  name: string;
  className: string;
  parameters: FakeParameter[];
}

interface FakeMixer {
  /** En dB (-Infinity = -inf), como el fader de Live. */
  volume: FakeParameter;
  pan: FakeParameter;
  sends: FakeParameter[];
  mute: boolean;
  solo: boolean;
  arm: boolean;
}

interface FakeTrack {
  name: string;
  type: TrackType;
  color: string;
  devices: FakeDevice[];
  /** scene index → clip */
  clips: Record<number, FakeClip>;
  mixer: FakeMixer;
  /** Ordenados por inicio, como Track.arrangement_clips. */
  arrangement: FakeArrangementClip[];
}

interface FakeReturn {
  name: string;
  color: string;
  mixer: FakeMixer;
  devices: FakeDevice[];
}

interface State {
  tempo: number;
  timeSignature: TimeSignature;
  scenes: string[];
  tracks: FakeTrack[];
  returns: FakeReturn[];
  master: FakeMixer;
  masterDevices: FakeDevice[];
  /** track → compresor (índice) → track que lo dispara por sidechain. */
  sidechains: Record<string, number>;
}

export interface FakeTrackInit {
  name: string;
  type?: TrackType;
  devices?: string[];
}

/** Archivos de audio que "existen" para createAudioClip. */
export const FAKE_AUDIO_FILES: string[] = ['/samples/Break 120.wav', 'C:/samples/Vox.wav'];

const deviceOn = (): FakeParameter => ({
  name: 'Device On',
  value: 1,
  min: 0,
  max: 1,
  scale: 'options',
  options: ['Off', 'On'],
});

interface DumpedDevice {
  class_name: string;
  parameters: ([string, string] | [string, string, string[]])[];
}

/** Un parámetro del volcado real de Live, con la escala que sugiere su unidad. */
function fromDump([name, shown, options]:
  [string, string] | [string, string, string[]]): FakeParameter {
  if (options !== undefined) {
    return {
      name,
      value: Math.max(0, options.indexOf(shown)),
      min: 0,
      max: options.length - 1,
      scale: 'options',
      options,
    };
  }
  const match = /^(-?inf|-?\d+(?:\.\d+)?)\s*(kHz|Hz|dB|%|ms|s)?$/.exec(shown.trim());
  const number = match?.[1]?.endsWith('inf') === true ? -Infinity : Number(match?.[1] ?? 0);
  switch (match?.[2]) {
    case 'kHz':
    case 'Hz': {
      const hz = match[2] === 'kHz' ? number * 1000 : number;
      const value = Math.min(1, Math.max(0, Math.log(hz / 20) / Math.log(1000)));
      return { name, value, min: 0, max: 1, scale: 'freq' };
    }
    case 'dB':
      return { name, value: number, min: -Infinity, max: 36, scale: 'db' };
    case '%':
      return { name, value: number / 100, min: -1, max: 2, scale: 'percent' };
    case 'ms':
    case 's':
      return {
        name,
        value: match[2] === 'ms' ? number / 1000 : number,
        min: 0,
        max: 60,
        scale: 'time',
      };
    default:
      return { name, value: number, min: -1000, max: 1000, scale: 'plain' };
  }
}

const DUMP = LIVE_PARAMETERS as unknown as Record<string, DumpedDevice | string>;

function dumpedDevice(name: string): FakeDevice | undefined {
  const device = DUMP[name];
  if (device === undefined || typeof device === 'string') return undefined;
  return { name, className: device.class_name, parameters: device.parameters.map(fromDump) };
}

/** Algunos devices nativos con parámetros parecidos a los de Live. */
const NATIVE_DEVICES: Record<string, () => FakeParameter[]> = {
  Operator: () => [
    deviceOn(),
    { name: 'Filter Freq', value: 1, min: 0, max: 1, scale: 'freq' },
    {
      name: 'Osc-A Wave',
      value: 0,
      min: 0,
      max: 2,
      scale: 'options',
      options: ['Sin', 'Saw', 'Square'],
    },
    { name: 'Volume', value: 0, min: -36, max: 0, scale: 'db' },
  ],
  Wavetable: () => [deviceOn(), { name: 'Filter 1 Freq', value: 1, min: 0, max: 1, scale: 'freq' }],
  Drift: () => [deviceOn()],
  'Drum Rack': () => [deviceOn()],
  Simpler: () => [deviceOn()],
  Utility: () => [deviceOn(), { name: 'Gain', value: 0, min: -35, max: 35, scale: 'db' }],
  'Auto Filter': () => [deviceOn(), { name: 'Frequency', value: 1, min: 0, max: 1, scale: 'freq' }],
  Reverb: () => [deviceOn(), { name: 'Dry/Wet', value: 0.5, min: 0, max: 1, scale: 'plain' }],
  Compressor: () => [deviceOn(), { name: 'Threshold', value: 0, min: -60, max: 0, scale: 'db' }],
};

const BROWSER: BrowserItem[] = [
  { name: 'Operator', uri: 'query:Operator', category: 'instruments', path: '', isDevice: true },
  {
    name: 'Dark Bass.adv',
    uri: 'query:DarkBass',
    category: 'instruments',
    path: 'Operator/Bass',
    isDevice: false,
  },
  { name: '909 Core Kit.adg', uri: 'query:909', category: 'drums', path: '', isDevice: false },
  { name: '808 Core Kit.adg', uri: 'query:808', category: 'drums', path: '', isDevice: false },
  { name: 'Sub Bass.adv', uri: 'query:SubBass', category: 'sounds', path: 'Bass', isDevice: false },
  { name: 'Reverb', uri: 'query:Reverb', category: 'audio_effects', path: '', isDevice: true },
  {
    name: `${PROBE_DEVICE_NAME}.amxd`,
    uri: 'query:FrequencIAProbe',
    category: 'audio_effects',
    path: 'Max Audio Effect',
    isDevice: false,
  },
];

const PROBE_ITEM = `${PROBE_DEVICE_NAME}.amxd`;

/**
 * Los dos parámetros del device de Max for Live (live.numbox): `probe_id` y `port`. Como en Live
 * 12.4.16: un parámetro entero de Max for Live va de 0 a 255; `port` es decimal.
 */
const probeParameters = (): FakeParameter[] => [
  deviceOn(),
  { name: 'probe_id', value: 0, min: 0, max: 255, scale: 'plain' },
  { name: 'port', value: 9874, min: 1024, max: 65535, scale: 'plain' },
];

const level = (name: string, value: number): FakeParameter => ({
  name,
  value,
  min: -Infinity,
  max: 6,
  scale: 'db',
});

function newMixer(sends: number): FakeMixer {
  return {
    volume: level('Track Volume', 0),
    pan: { name: 'Track Panning', value: 0, min: -1, max: 1, scale: 'pan' },
    sends: Array.from({ length: sends }, (_, i) =>
      level(`Send ${String.fromCharCode(65 + i)}`, -Infinity),
    ),
    mute: false,
    solo: false,
    arm: false,
  };
}

function newTrack(name: string, type: TrackType, devices: FakeDevice[], sends = 0): FakeTrack {
  return {
    name,
    type,
    color: '#FF3636',
    devices,
    clips: {},
    mixer: newMixer(sends),
    arrangement: [],
  };
}

function display(parameter: FakeParameter, value: number): string {
  switch (parameter.scale) {
    case 'options':
    case 'switch':
      return parameter.options?.[Math.round(value)] ?? String(value);
    case 'freq': {
      const hz = 20 * 1000 ** value;
      return hz >= 1000 ? `${(hz / 1000).toFixed(2)} kHz` : `${hz.toFixed(1)} Hz`;
    }
    case 'db':
      return value === -Infinity ? '-inf dB' : `${value.toFixed(1)} dB`;
    case 'pan': {
      const amount = Math.round(Math.abs(value) * 50);
      return amount === 0 ? 'C' : `${String(amount)}${value < 0 ? 'L' : 'R'}`;
    }
    case 'plain':
      return value.toFixed(2);
    case 'percent':
      return `${(value * 100).toFixed(1)} %`;
    case 'time':
      return value < 1 ? `${(value * 1000).toFixed(1)} ms` : `${value.toFixed(2)} s`;
  }
}

/** Inversa simple de display() para display_value (lo que en Live hace el Remote Script). */
function fromDisplay(parameter: FakeParameter, text: string): number {
  if (parameter.options !== undefined) {
    const index = parameter.options.findIndex(
      (option) => option.toLowerCase() === text.trim().toLowerCase(),
    );
    if (index === -1)
      throw new GatewayError('BAD_REQUEST', `options are: ${parameter.options.join(', ')}`);
    return index;
  }
  if (parameter.scale === 'db' && /^\s*-inf/i.test(text)) return parameter.min;
  const match = /(-?\d+(?:\.\d+)?)\s*(k?hz|db|ms|s|%)?/i.exec(text);
  if (match === null) throw new GatewayError('BAD_REQUEST', `'${text}' has no number`);
  const number = Number(match[1]);
  const unit = (match[2] ?? '').toLowerCase();
  if (parameter.scale === 'freq') {
    if (!unit.endsWith('hz'))
      throw new GatewayError('BAD_REQUEST', `'${text}' does not match the parameter units`);
    const hz = unit === 'khz' ? number * 1000 : number;
    return Math.min(1, Math.max(0, Math.log(hz / 20) / Math.log(1000)));
  }
  if (parameter.scale === 'percent') return number / 100;
  if (parameter.scale === 'time') return unit === 'ms' || unit === '' ? number / 1000 : number;
  return Math.min(parameter.max, Math.max(parameter.min, number));
}

function resolve(parameter: FakeParameter, target: ParameterTarget): number {
  const value = 'value' in target ? target.value : fromDisplay(parameter, target.displayValue);
  if (value < parameter.min || value > parameter.max) {
    throw new GatewayError(
      'BAD_REQUEST',
      `value must be between ${String(parameter.min)} and ${String(parameter.max)}`,
    );
  }
  return value;
}

function envelopeKey(parameter: ParameterRef): string {
  if ('deviceIndex' in parameter)
    return `${String(parameter.deviceIndex)}:${String(parameter.parameterIndex)}`;
  return parameter.mixer === 'send' ? `send:${String(parameter.sendIndex)}` : parameter.mixer;
}

/** Mismos escalones que escribe el Remote Script (rampas lineales, valor fijo fuera). */
function envelopeSteps(points: [number, number][], step: number, end: number): EnvelopeStep[] {
  const steps: EnvelopeStep[] = [];
  const [firstTime, firstValue] = points[0] ?? [0, 0];
  if (firstTime > 0) steps.push({ start: 0, length: firstTime, value: firstValue });
  for (let i = 0; i + 1 < points.length; i += 1) {
    const [t0, v0] = points[i] ?? [0, 0];
    const [t1, v1] = points[i + 1] ?? [0, 0];
    for (let time = t0; time < t1 - 1e-9; time += step) {
      steps.push({
        start: time,
        length: Math.min(step, t1 - time),
        value: v0 + ((v1 - v0) * (time - t0)) / (t1 - t0),
      });
    }
  }
  const [lastTime, lastValue] = points.at(-1) ?? [0, 0];
  if (lastTime < end) steps.push({ start: lastTime, length: end - lastTime, value: lastValue });
  return steps;
}

// Devices hechos a mano (los tests dependen de sus parámetros) con su clase de Live; el resto
// sale del volcado real.
const HANDMADE: Record<string, string> = {
  Operator: 'Operator',
  'Drum Rack': 'DrumGroupDevice',
  Simpler: 'OriginalSimpler',
};

function makeDevice(name: string): FakeDevice | undefined {
  if (name === PROBE_DEVICE_NAME) {
    return { name, className: 'MxDeviceAudioEffect', parameters: probeParameters() };
  }
  const handmade = NATIVE_DEVICES[name];
  const className = HANDMADE[name];
  if (className !== undefined && handmade !== undefined) {
    return { name, className, parameters: handmade() };
  }
  return (
    dumpedDevice(name) ??
    (handmade === undefined ? undefined : { name, className: name, parameters: handmade() })
  );
}

const normalize = (name: string): string =>
  name.toLowerCase().split(/\s+/).filter(Boolean).join(' ');

/** Igual que set_device_parameters del Remote Script: resuelve todo y recién después aplica. */
function applyChanges(
  device: FakeDevice,
  changes: ParameterChangeSpec[],
  strict: boolean,
): ParameterChanges {
  const resolved: [FakeParameter, number][] = [];
  const skipped: ParameterChanges['skipped'] = [];
  for (const change of changes) {
    const label =
      typeof change.parameter === 'number'
        ? `parameter ${String(change.parameter)}`
        : (change.parameter[0] ?? '');
    const parameter =
      typeof change.parameter === 'number'
        ? device.parameters[change.parameter]
        : change.parameter
            .map((alias) => device.parameters.find((p) => normalize(p.name) === normalize(alias)))
            .find((found) => found !== undefined);
    try {
      if (parameter === undefined) throw new GatewayError('BAD_REQUEST', 'not found');
      resolved.push([parameter, resolve(parameter, change.value)]);
    } catch (error) {
      const reason = (error as Error).message;
      const name = parameter?.name ?? label;
      if (strict && change.optional !== true) {
        throw new GatewayError('BAD_REQUEST', `'${name}': ${reason}; nothing was changed`);
      }
      skipped.push({ name, reason });
    }
  }
  const changed = resolved.map(([parameter, value]) => {
    const previousDisplay = display(parameter, parameter.value);
    parameter.value = value;
    return { name: parameter.name, display: display(parameter, value), previousDisplay };
  });
  return { changed, skipped };
}

/**
 * Live en memoria para tests. Se comporta como el Remote Script en lo que importa:
 * mismos errores (NOT_FOUND / BAD_REQUEST) y un paso de undo por operación.
 */
export class FakeAbletonGateway implements AbletonGateway {
  readonly calls: string[] = [];
  /** Samples cargados con loadSample (para tests de Quick Loop y load_sample). */
  readonly loadedSamples: { trackIndex: number; sample: string; oneShot: boolean }[] = [];
  /** Drum Racks armados con buildDrumRack (para tests). */
  readonly drumRacks: {
    trackIndex: number;
    pads: { note: number; name: string; sample: string }[];
  }[] = [];
  isPlaying = false;
  readonly #hiddenBrowserItems: string[] = [];
  /** Saca del browser los items cuyo nombre contiene `name` (por ejemplo, el device no instalado). */
  hideBrowserItem(name: string): void {
    this.#hiddenBrowserItems.push(name);
  }

  /** true = como un Live sin Song.move_device: load_browser_item deja el device al final. */
  cannotMoveDevices = false;
  #state: State;
  #undoStack: State[] = [];
  #failures = new Map<string, GatewayError>();
  /** Pasos de undo extra que Live registra por cada sample cargado. */
  #extraUndoSteps = 0;

  constructor(init: { tempo?: number; tracks?: FakeTrackInit[]; scenes?: number } = {}) {
    this.#state = {
      tempo: init.tempo ?? 120,
      timeSignature: { numerator: 4, denominator: 4 },
      scenes: Array.from({ length: init.scenes ?? 8 }, (_, i) => `Scene ${String(i + 1)}`),
      tracks: (init.tracks ?? []).map((track) =>
        newTrack(
          track.name,
          track.type ?? 'midi',
          (track.devices ?? []).map(
            (name) => makeDevice(name) ?? { name, className: name, parameters: [deviceOn()] },
          ),
        ),
      ),
      returns: [],
      master: newMixer(0),
      masterDevices: [],
      sidechains: {},
    };
  }

  /** La próxima llamada a `method` falla con este error (para tests de errores). */
  failNext(method: keyof AbletonGateway, code: string, message: string): void {
    this.#failures.set(method, new GatewayError(code, message));
  }

  get tempo(): number {
    return this.#state.tempo;
  }

  get timeSignature(): TimeSignature {
    return this.#state.timeSignature;
  }

  set timeSignature(signature: TimeSignature) {
    this.#state.timeSignature = signature;
  }

  get sceneCount(): number {
    return this.#state.scenes.length;
  }

  get trackNames(): string[] {
    return this.#state.tracks.map((track) => track.name);
  }

  get returnNames(): string[] {
    return this.#state.returns.map((track) => track.name);
  }

  trackColor(trackIndex: number): string | undefined {
    return this.#state.tracks[trackIndex]?.color;
  }

  devices(trackIndex: number): DeviceSummary[] {
    return (this.#state.tracks[trackIndex]?.devices ?? []).map(({ name, className }) => ({
      name,
      className,
    }));
  }

  clip(trackIndex: number, sceneIndex: number): FakeClip | undefined {
    return this.#state.tracks[trackIndex]?.clips[sceneIndex];
  }

  arrangement(trackIndex: number): FakeArrangementClip[] {
    return this.#state.tracks[trackIndex]?.arrangement ?? [];
  }

  getSessionInfo(): Promise<SessionInfo> {
    return this.#run('getSessionInfo', () => ({
      tempo: this.#state.tempo,
      timeSignature: { ...this.#state.timeSignature },
      isPlaying: this.isPlaying,
      tracks: this.#state.tracks.map((track, index) => ({
        index,
        name: track.name,
        type: track.type,
        color: track.color,
        groupIndex: null,
        mute: track.mixer.mute,
        solo: track.mixer.solo,
        arm: track.type === 'group' ? null : track.mixer.arm,
        devices: track.devices.map(({ name, className }) => ({ name, className })),
      })),
      returnTracks: this.#state.returns.map((track, index) => ({
        index,
        name: track.name,
        color: track.color,
        mute: track.mixer.mute,
        solo: track.mixer.solo,
        devices: [],
      })),
      scenes: this.#state.scenes.map((name, index) => ({ index, name })),
      selectedTrack: null,
    }));
  }

  setTempo(bpm: number): Promise<number> {
    return this.#mutate('setTempo', () => {
      this.#state.tempo = bpm;
      return bpm;
    });
  }

  setTimeSignature(signature: TimeSignature): Promise<TimeSignature> {
    return this.#mutate('setTimeSignature', () => {
      this.#state.timeSignature = { ...signature };
      return { ...signature };
    });
  }

  /** Dónde arranca Play en Live (el marcador de inicio). */
  insertMarker = 0;
  setPlayback(playing: boolean): Promise<boolean> {
    return this.#run('setPlayback', () => {
      // Como Live: Play arranca desde el marcador de inicio.
      if (playing && !this.isPlaying) this.currentTime = this.insertMarker;
      this.isPlaying = playing;
      return playing;
    });
  }

  createScene(options: { index?: number; name?: string }): Promise<{
    sceneIndex: number;
    name: string;
  }> {
    return this.#mutate('createScene', () => {
      const count = this.#state.scenes.length;
      const index = options.index ?? -1;
      if (index > count)
        throw new GatewayError('NOT_FOUND', `index must be -1 or 0..${String(count)}`);
      const sceneIndex = index === -1 ? count : index;
      const name = options.name ?? '';
      this.#state.scenes.splice(sceneIndex, 0, name);
      for (const track of this.#state.tracks) {
        const shifted: Record<number, FakeClip> = {};
        for (const [key, clip] of Object.entries(track.clips)) {
          const scene = Number(key);
          shifted[scene >= sceneIndex ? scene + 1 : scene] = clip;
        }
        track.clips = shifted;
      }
      return { sceneIndex, name };
    });
  }

  fireScene(sceneIndex: number): Promise<void> {
    return this.#run('fireScene', () => {
      this.#checkScene(sceneIndex);
      for (const track of this.#state.tracks) {
        const clip = track.clips[sceneIndex];
        if (clip !== undefined) clip.playing = true;
      }
      this.isPlaying = true;
    });
  }

  createMidiTrack(options: { index?: number; name?: string }): Promise<CreatedTrack> {
    return this.#mutate('createMidiTrack', () => this.#insertTrack('midi', 'MIDI', options));
  }

  createAudioTrack(options: { index?: number; name?: string }): Promise<CreatedTrack> {
    return this.#mutate('createAudioTrack', () => this.#insertTrack('audio', 'Audio', options));
  }

  createReturnTrack(options: { name?: string }): Promise<{ returnIndex: number; name: string }> {
    return this.#mutate('createReturnTrack', () => {
      const returnIndex = this.#state.returns.length;
      const letter = String.fromCharCode(65 + returnIndex);
      const name = options.name ?? `${letter}-Return`;
      this.#state.returns.push({ name, color: '#9A9A9A', mixer: newMixer(0), devices: [] });
      for (const mixer of [
        ...this.#state.tracks.map((track) => track.mixer),
        ...this.#state.returns.map((track) => track.mixer),
      ]) {
        mixer.sends.push(level(`Send ${letter}`, -Infinity));
      }
      return { returnIndex, name };
    });
  }

  deleteTrack(trackIndex: number): Promise<{ deleted: string; trackCount: number }> {
    return this.#mutate('deleteTrack', () => {
      const track = this.#track(trackIndex);
      if (this.#state.tracks.length === 1) {
        throw new GatewayError('BAD_REQUEST', `Live could not delete '${track.name}'`);
      }
      this.#state.tracks.splice(trackIndex, 1);
      return { deleted: track.name, trackCount: this.#state.tracks.length };
    });
  }

  getTrack(trackIndex: number): Promise<TrackDetail> {
    return this.#run('getTrack', () => {
      const track = this.#track(trackIndex);
      return {
        index: trackIndex,
        name: track.name,
        type: track.type,
        mixer: this.#mixerState(track.mixer, 'track'),
        devices: track.devices.map((device, index) => ({
          index,
          name: device.name,
          className: device.className,
          isOn: (device.parameters.find((p) => p.name === 'Device On')?.value ?? 1) >= 0.5,
        })),
        clips: Object.entries(track.clips).map(([scene, clip]) => ({
          sceneIndex: Number(scene),
          name: clip.name,
          length: clip.length,
          isMidi: clip.isMidi,
          isPlaying: clip.playing,
        })),
        arrangementClips: track.arrangement.map(({ name, startTime, endTime }) => ({
          name,
          startTime,
          endTime,
        })),
      };
    });
  }

  setMixer(target: MixerTarget, changes: MixerChanges): Promise<MixerState> {
    return this.#mutate('setMixer', () => {
      const mixer = this.#mixer(target);
      if (target.kind === 'master' && ['mute', 'solo', 'arm'].some((key) => key in changes)) {
        throw new GatewayError('BAD_REQUEST', 'the master track has no mute, solo or arm');
      }
      if (changes.arm !== undefined && target.kind !== 'track') {
        throw new GatewayError('BAD_REQUEST', 'this track cannot be armed');
      }
      // Primero se resuelven todos los valores: si uno es inválido, no se cambia nada.
      const updates: [FakeParameter, number][] = [];
      if (changes.volume !== undefined) {
        updates.push([mixer.volume, resolve(mixer.volume, { displayValue: changes.volume })]);
      }
      if (changes.pan !== undefined)
        updates.push([mixer.pan, resolve(mixer.pan, { value: changes.pan })]);
      for (const send of changes.sends ?? []) {
        const parameter = mixer.sends[send.index];
        if (parameter === undefined) {
          throw new GatewayError(
            'NOT_FOUND',
            `send ${String(send.index)} does not exist (the set has ${String(mixer.sends.length)} return tracks)`,
          );
        }
        updates.push([parameter, resolve(parameter, { displayValue: send.level })]);
      }
      for (const [parameter, value] of updates) parameter.value = value;
      if (changes.mute !== undefined) mixer.mute = changes.mute;
      if (changes.solo !== undefined) mixer.solo = changes.solo;
      if (changes.arm !== undefined) mixer.arm = changes.arm;
      return this.#mixerState(mixer, target.kind);
    });
  }

  renameTrack(trackIndex: number, name: string): Promise<string> {
    return this.#mutate('renameTrack', () => {
      this.#track(trackIndex).name = name;
      return name;
    });
  }

  setTrackColor(trackIndex: number, color: string): Promise<string> {
    return this.#mutate('setTrackColor', () => {
      const track = this.#track(trackIndex);
      track.color = color.toUpperCase();
      return track.color;
    });
  }

  createMidiClip(options: {
    trackIndex: number;
    sceneIndex: number;
    length: number;
    name?: string;
    notes?: Note[];
  }): Promise<CreatedClip> {
    return this.#mutate('createMidiClip', () => {
      const track = this.#track(options.trackIndex);
      if (track.type !== 'midi') {
        throw new GatewayError(
          'BAD_REQUEST',
          `track ${String(options.trackIndex)} is not a MIDI track`,
        );
      }
      this.#emptySlot(options.trackIndex, options.sceneIndex);
      const clip = this.#newClip(options.length, options.name ?? '', true);
      clip.notes = [...(options.notes ?? [])];
      track.clips[options.sceneIndex] = clip;
      return {
        trackIndex: options.trackIndex,
        sceneIndex: options.sceneIndex,
        length: clip.length,
        name: clip.name,
        notesAdded: clip.notes.length,
      };
    });
  }

  addNotes(trackIndex: number, ref: ClipRef, notes: Note[]): Promise<number> {
    return this.#mutate('addNotes', () => {
      this.#midiClip(trackIndex, ref).notes.push(...notes);
      return notes.length;
    });
  }

  getClipNotes(trackIndex: number, ref: ClipRef): Promise<ClipNotes> {
    return this.#run('getClipNotes', () => {
      const clip = this.#midiClip(trackIndex, ref);
      const notes = [...clip.notes].sort((a, b) => a.startTime - b.startTime || a.pitch - b.pitch);
      return { length: clip.length, notes };
    });
  }

  replaceNotes(
    trackIndex: number,
    ref: ClipRef,
    notes: Note[],
  ): Promise<{ removed: number; added: number }> {
    return this.#mutate('replaceNotes', () => {
      const clip = this.#midiClip(trackIndex, ref);
      const removed = clip.notes.length;
      clip.notes = [...notes];
      return { removed, added: notes.length };
    });
  }

  getClip(trackIndex: number, ref: ClipRef): Promise<ClipDetail> {
    return this.#run('getClip', () => {
      const clip = this.#clipRef(trackIndex, ref);
      return {
        trackIndex,
        sceneIndex: typeof ref === 'number' ? ref : null,
        arrangementIndex: typeof ref === 'number' ? null : ref.arrangementIndex,
        name: clip.name,
        isMidi: clip.isMidi,
        startMarker: 0,
        endMarker: clip.loopEnd,
        isPlaying: clip.playing,
        noteCount: clip.isMidi ? clip.notes.length : null,
        ...this.#loop(clip),
      };
    });
  }

  setClipLoop(
    trackIndex: number,
    ref: ClipRef,
    loop: { looping?: boolean; loopStart?: number; loopEnd?: number },
  ): Promise<ClipLoop> {
    return this.#mutate('setClipLoop', () => {
      const clip = this.#clipRef(trackIndex, ref);
      const start = loop.loopStart ?? clip.loopStart;
      const end = loop.loopEnd ?? clip.loopEnd;
      if (start >= end) {
        throw new GatewayError(
          'BAD_REQUEST',
          `loop_start (${String(start)}) must be before loop_end (${String(end)})`,
        );
      }
      clip.looping = loop.looping ?? clip.looping;
      clip.loopStart = start;
      clip.loopEnd = end;
      clip.length = end - start;
      return this.#loop(clip);
    });
  }

  fireClip(trackIndex: number, sceneIndex: number): Promise<void> {
    return this.#run('fireClip', () => {
      const clip = this.#track(trackIndex).clips[sceneIndex];
      if (clip === undefined) {
        throw new GatewayError(
          'BAD_REQUEST',
          `no clip in track ${String(trackIndex)}, scene ${String(sceneIndex)}`,
        );
      }
      clip.playing = true;
      this.isPlaying = true;
    });
  }

  stopClip(trackIndex: number): Promise<void> {
    return this.#run('stopClip', () => {
      for (const clip of Object.values(this.#track(trackIndex).clips)) clip.playing = false;
    });
  }

  duplicateClipToArrangement(
    trackIndex: number,
    ref: ClipRef,
    time: number,
  ): Promise<{ startTime: number; endTime: number }> {
    return this.#mutate('duplicateClipToArrangement', () => {
      const clip = this.#clipRef(trackIndex, ref);
      const placed = this.#place(trackIndex, structuredClone(clip), time);
      return { startTime: placed.startTime, endTime: placed.endTime };
    });
  }

  createAudioClip(
    trackIndex: number,
    filePath: string,
    at: { sceneIndex: number } | { time: number },
  ): Promise<{ name: string; length: number }> {
    return this.#mutate('createAudioClip', () => {
      if (!FAKE_AUDIO_FILES.includes(filePath)) {
        throw new GatewayError(
          'BAD_REQUEST',
          `file not found (pass an absolute path): ${filePath}`,
        );
      }
      const track = this.#track(trackIndex);
      if (track.type !== 'audio') {
        throw new GatewayError('BAD_REQUEST', `track ${String(trackIndex)} is not an audio track`);
      }
      const name = (filePath.split('/').at(-1) ?? filePath).replace(/\.\w+$/, '');
      if ('sceneIndex' in at) {
        this.#emptySlot(trackIndex, at.sceneIndex);
        track.clips[at.sceneIndex] = this.#newClip(8, name, false);
      } else {
        this.#place(trackIndex, this.#newClip(8, name, false), at.time);
      }
      return { name, length: 8 };
    });
  }

  setClipEnvelope(
    trackIndex: number,
    ref: ClipRef,
    parameter: ParameterRef,
    points: EnvelopePoint[],
    step = 0.25,
  ): Promise<EnvelopeWritten> {
    return this.#mutate('setClipEnvelope', () => {
      const clip = this.#clipRef(trackIndex, ref);
      const target = this.#parameter(trackIndex, parameter);
      const resolved = points
        .map((point): [number, number] => {
          if (point.time > clip.length) {
            throw new GatewayError(
              'BAD_REQUEST',
              `point at beat ${String(point.time)} is past the clip end (${String(clip.length)} beats)`,
            );
          }
          return [point.time, resolve(target, point.value)];
        })
        .sort((a, b) => a[0] - b[0]);
      const steps = envelopeSteps(resolved, step, clip.length);
      clip.envelopes[envelopeKey(parameter)] = steps;
      return {
        parameter: target.name,
        steps: steps.length,
        first: display(target, resolved[0]?.[1] ?? 0),
        last: display(target, resolved.at(-1)?.[1] ?? 0),
      };
    });
  }

  clearClipEnvelope(trackIndex: number, ref: ClipRef, parameter: ParameterRef): Promise<string> {
    return this.#mutate('clearClipEnvelope', () => {
      const clip = this.#clipRef(trackIndex, ref);
      const target = this.#parameter(trackIndex, parameter);
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- mapa de envolventes
      delete clip.envelopes[envelopeKey(parameter)];
      return target.name;
    });
  }

  /** Vista, posición y loop del Arrangement: no son parte del set que se deshace. */
  view: DocumentView = 'session';
  currentTime = 0;
  loop: ArrangementLoop = { enabled: false, start: 0, length: 16 };

  createArrangementClip(options: {
    trackIndex: number;
    time: number;
    length: number;
    name?: string;
    notes?: Note[];
  }): Promise<CreatedArrangementClip> {
    return this.#mutate('createArrangementClip', () => {
      const track = this.#track(options.trackIndex);
      if (track.type !== 'midi') {
        throw new GatewayError(
          'BAD_REQUEST',
          `track ${String(options.trackIndex)} is not a MIDI track`,
        );
      }
      const start = options.time;
      const end = start + options.length;
      const overlapped = track.arrangement.findIndex(
        (clip) => clip.startTime < end - 1e-6 && clip.endTime > start + 1e-6,
      );
      const other = track.arrangement[overlapped];
      if (other !== undefined) {
        throw new GatewayError(
          'BAD_REQUEST',
          `overlaps arrangement clip ${String(overlapped)} '${other.name}' (beats ${String(other.startTime)}-${String(other.endTime)}); delete it or choose another place`,
        );
      }
      const clip = this.#newClip(options.length, options.name ?? '', true);
      clip.notes = [...(options.notes ?? [])];
      const placed = this.#place(options.trackIndex, clip, start);
      return {
        trackIndex: options.trackIndex,
        arrangementIndex: track.arrangement.indexOf(placed),
        startTime: placed.startTime,
        endTime: placed.endTime,
        name: placed.name,
        notesAdded: placed.notes.length,
      };
    });
  }

  getArrangement(): Promise<ArrangementState> {
    return this.#run('getArrangement', () => {
      const ends = this.#state.tracks.flatMap((track) =>
        track.arrangement.map((clip) => clip.endTime),
      );
      return {
        songLength: Math.max(0, ...ends),
        currentTime: this.currentTime,
        loop: { ...this.loop },
        view: this.view,
        cuePoints: [],
        tracks: this.#state.tracks.map((track, trackIndex) => ({
          trackIndex,
          name: track.name,
          clips: track.arrangement.map((clip, arrangementIndex) => ({
            arrangementIndex,
            name: clip.name,
            startTime: clip.startTime,
            endTime: clip.endTime,
            isMidi: clip.isMidi,
            muted: clip.muted,
          })),
        })),
      };
    });
  }

  deleteArrangementClip(
    trackIndex: number,
    arrangementIndex: number,
  ): Promise<{ deleted: string; startTime: number; endTime: number }> {
    return this.#mutate('deleteArrangementClip', () => {
      const clip = this.#arrangementClip(trackIndex, arrangementIndex);
      this.#track(trackIndex).arrangement.splice(arrangementIndex, 1);
      return { deleted: clip.name, startTime: clip.startTime, endTime: clip.endTime };
    });
  }

  setArrangement(
    changes: ArrangementChanges,
  ): Promise<{ view: DocumentView | null; currentTime: number; loop: ArrangementLoop }> {
    return this.#run('setArrangement', () => {
      this.view = changes.view ?? this.view;
      this.currentTime = changes.time ?? this.currentTime;
      this.loop = {
        enabled: changes.loopEnabled ?? this.loop.enabled,
        start: changes.loopStart ?? this.loop.start,
        length: changes.loopLength ?? this.loop.length,
      };
      return { view: this.view, currentTime: this.currentTime, loop: { ...this.loop } };
    });
  }

  /** false = Live anterior a 12.3: buildDrumRack falla con UNSUPPORTED. */
  drumRackChains = true;

  buildDrumRack(
    trackIndex: number,
    pads: { filePath: string; note: number; name?: string; chokeGroup?: number }[],
  ): Promise<{
    deviceIndex: number;
    pads: { note: number; name: string; sample: string }[];
    undoSteps: number;
  }> {
    return this.#mutate('buildDrumRack', () => {
      const missing = pads.find((pad) => !FAKE_AUDIO_FILES.includes(pad.filePath));
      if (missing !== undefined) {
        throw new GatewayError(
          'BAD_REQUEST',
          `file not found (pass an absolute path): ${missing.filePath}`,
        );
      }
      if (new Set(pads.map((pad) => pad.note)).size !== pads.length) {
        throw new GatewayError('BAD_REQUEST', 'each pad needs its own note');
      }
      const track = this.#track(trackIndex);
      if (track.type !== 'midi') {
        throw new GatewayError('BAD_REQUEST', `track ${String(trackIndex)} is not a MIDI track`);
      }
      if (!this.drumRackChains) {
        throw new GatewayError('UNSUPPORTED', 'building a Drum Rack from samples needs Live 12.3');
      }
      const deviceIndex = track.devices.length;
      track.devices.push({
        name: 'Drum Rack',
        className: 'DrumGroupDevice',
        parameters: [deviceOn()],
      });
      const built = pads.map((pad) => ({
        note: pad.note,
        name: pad.name ?? '',
        sample: pad.filePath.split('/').at(-1) ?? pad.filePath,
      }));
      this.drumRacks.push({ trackIndex, pads: built.map((pad) => ({ ...pad })) });
      // Como Live: las cargas de samples de un comando son un solo paso de undo extra.
      this.#extraUndoSteps = 1;
      return { deviceIndex, pads: built, undoSteps: 2 };
    });
  }

  loadSample(
    trackIndex: number,
    filePath: string,
    options: { oneShot?: boolean } = {},
  ): Promise<{ deviceIndex: number; sample: string; undoSteps: number }> {
    return this.#mutate('loadSample', () => {
      if (!FAKE_AUDIO_FILES.includes(filePath)) {
        throw new GatewayError(
          'BAD_REQUEST',
          `file not found (pass an absolute path): ${filePath}`,
        );
      }
      const track = this.#track(trackIndex);
      if (track.type !== 'midi') {
        throw new GatewayError('BAD_REQUEST', `track ${String(trackIndex)} is not a MIDI track`);
      }
      let deviceIndex = track.devices.findIndex((device) => device.className === 'OriginalSimpler');
      if (deviceIndex === -1) {
        deviceIndex = track.devices.length;
        track.devices.push({
          name: 'Simpler',
          className: 'OriginalSimpler',
          parameters: [deviceOn()],
        });
      }
      const sample = filePath.split('/').at(-1) ?? filePath;
      this.loadedSamples.push({ trackIndex, sample, oneShot: options.oneShot ?? false });
      // Como en Live: la carga del sample es un paso de undo propio que no cambia nada visible.
      this.#extraUndoSteps = 1;
      return { deviceIndex, sample, undoSteps: 2 };
    });
  }

  insertDevice(
    host: DeviceHost,
    deviceName: string,
    deviceIndex?: number,
    parameters?: ParameterChangeSpec[],
  ): Promise<InsertedDevice & Partial<ParameterChanges>> {
    return this.#mutate('insertDevice', () => {
      const { devices } = this.#host(host);
      const device = makeDevice(deviceName);
      if (device === undefined) {
        throw new GatewayError(
          'BAD_REQUEST',
          `Live could not insert '${deviceName}': unknown device`,
        );
      }
      const position =
        deviceIndex === undefined || deviceIndex === -1 || deviceIndex > devices.length
          ? devices.length
          : deviceIndex;
      devices.splice(position, 0, device);
      // Como Live: insertar con parámetros son dos pasos de undo.
      const withParameters = parameters !== undefined && parameters.length > 0;
      if (withParameters) this.#extraUndoSteps = 1;
      return {
        trackIndex: typeof host === 'number' ? host : null,
        deviceIndex: position,
        name: device.name,
        className: device.className,
        undoSteps: withParameters ? 2 : 1,
        ...(parameters === undefined ? {} : applyChanges(device, parameters, false)),
      };
    });
  }

  searchBrowser(
    query: string,
    options: { category?: BrowserCategory; limit?: number } = {},
  ): Promise<BrowserResults> {
    return this.#run('searchBrowser', () => {
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      const items = BROWSER.filter(
        (item) =>
          !this.#hiddenBrowserItems.some((hidden) => item.name.includes(hidden)) &&
          (options.category === undefined || item.category === options.category) &&
          words.every((word) => `${item.name} ${item.path}`.toLowerCase().includes(word)),
      ).slice(0, options.limit ?? 20);
      return { items, complete: true };
    });
  }

  loadBrowserItem(
    trackIndex: number,
    uri: string,
    options: { deviceIndex?: number } = {},
  ): Promise<{ loaded: string; deviceIndex?: number; devices: DeviceSummary[] }> {
    return this.#mutate('loadBrowserItem', () => {
      const item = BROWSER.find((entry) => entry.uri === uri);
      if (item === undefined)
        throw new GatewayError('NOT_FOUND', 'unknown browser item; search the browser first');
      const track = this.#track(trackIndex);
      const name = item.name.replace(/\.(adg|adv|amxd)$/, '');
      const className =
        item.name === PROBE_ITEM
          ? 'MxDeviceAudioEffect'
          : item.category === 'drums'
            ? 'DrumGroupDevice'
            : item.isDevice
              ? name
              : 'InstrumentGroupDevice';
      const loadedDevice: FakeDevice = {
        name,
        className,
        parameters: (item.name === PROBE_ITEM
          ? probeParameters()
          : (NATIVE_DEVICES[name] ?? deviceOn)()) as FakeParameter[],
      };
      // Como Live con Song.move_device: si hay posición pedida y se puede mover, queda ahí.
      const wanted =
        options.deviceIndex === undefined || this.cannotMoveDevices
          ? track.devices.length
          : Math.min(options.deviceIndex, track.devices.length);
      track.devices.splice(wanted, 0, loadedDevice);
      return {
        loaded: item.name,
        deviceIndex: wanted,
        devices: track.devices.map(({ name: n, className: c }) => ({ name: n, className: c })),
      };
    });
  }

  deleteDevice(
    host: DeviceHost,
    deviceIndex: number,
  ): Promise<{ name: string; deviceCount: number }> {
    return this.#mutate('deleteDevice', () => {
      const { devices } = this.#host(host);
      const [removed] = devices.splice(deviceIndex, 1);
      if (removed === undefined) {
        throw new GatewayError('NOT_FOUND', `device ${String(deviceIndex)} does not exist`);
      }
      return { name: removed.name, deviceCount: devices.length };
    });
  }

  getDeviceParameters(host: DeviceHost, deviceIndex: number): Promise<DeviceDetail> {
    return this.#run('getDeviceParameters', () => {
      const device = this.#hostDevice(host, deviceIndex);
      return {
        trackIndex: typeof host === 'number' ? host : null,
        deviceIndex,
        name: device.name,
        className: device.className,
        parameters: device.parameters.map((parameter, index) => ({
          index,
          name: parameter.name,
          value: parameter.value,
          min: parameter.min,
          max: parameter.max,
          isQuantized: parameter.options !== undefined,
          isEnabled: true,
          display: display(parameter, parameter.value),
          ...(parameter.options === undefined ? {} : { options: parameter.options }),
        })),
      };
    });
  }

  setDeviceParameter(
    host: DeviceHost,
    deviceIndex: number,
    parameterIndex: number,
    target: ParameterTarget,
  ): Promise<ParameterChange> {
    return this.#mutate('setDeviceParameter', () => {
      const parameter = this.#hostDevice(host, deviceIndex).parameters[parameterIndex];
      if (parameter === undefined) {
        throw new GatewayError('BAD_REQUEST', `parameter ${String(parameterIndex)} does not exist`);
      }
      const previousDisplay = display(parameter, parameter.value);
      const value = resolve(parameter, target);
      parameter.value = value;
      return {
        parameterIndex,
        name: parameter.name,
        value,
        display: display(parameter, value),
        previousDisplay,
      };
    });
  }

  setDeviceParameters(
    host: DeviceHost,
    deviceIndex: number,
    changes: ParameterChangeSpec[],
  ): Promise<ParameterChanges & { name: string }> {
    return this.#mutate('setDeviceParameters', () => {
      const device = this.#hostDevice(host, deviceIndex);
      return { name: device.name, ...applyChanges(device, changes, true) };
    });
  }

  setDeviceOn(host: DeviceHost, deviceIndex: number, on: boolean): Promise<boolean> {
    return this.#mutate('setDeviceOn', () => {
      const parameter = this.#hostDevice(host, deviceIndex).parameters.find(
        (p) => p.name === 'Device On',
      );
      if (parameter === undefined)
        throw new GatewayError('UNSUPPORTED', 'device has no Device On parameter');
      parameter.value = on ? 1 : 0;
      return on;
    });
  }

  setSidechain(
    trackIndex: number,
    deviceIndex: number,
    sourceTrackIndex: number | null,
  ): Promise<{ name: string; source: string | null; enabled: boolean; undoSteps: number }> {
    return this.#mutate('setSidechain', () => {
      const device = this.#device(trackIndex, deviceIndex);
      const switchOn = device.parameters.find((p) => p.name === 'S/C On');
      if (switchOn === undefined) {
        throw new GatewayError(
          'UNSUPPORTED',
          `'${device.name}' has no sidechain input here (use Compressor or Glue Compressor)`,
        );
      }
      const key = `${String(trackIndex)}:${String(deviceIndex)}`;
      if (sourceTrackIndex === null) {
        switchOn.value = 0;
        // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- mapa de sidechains
        delete this.#state.sidechains[key];
        return { name: device.name, source: null, enabled: false, undoSteps: 1 };
      }
      if (sourceTrackIndex === trackIndex) {
        throw new GatewayError('BAD_REQUEST', 'a track cannot sidechain itself');
      }
      const source = this.#track(sourceTrackIndex);
      switchOn.value = 1;
      this.#state.sidechains[key] = sourceTrackIndex;
      // Como Live: el ruteo y S/C On son dos pasos de undo.
      this.#extraUndoSteps = 1;
      return { name: device.name, source: source.name, enabled: true, undoSteps: 2 };
    });
  }

  /** Para tests: qué track dispara el sidechain de un compresor. */
  sidechainSource(trackIndex: number, deviceIndex: number): number | undefined {
    return this.#state.sidechains[`${String(trackIndex)}:${String(deviceIndex)}`];
  }

  /** Niveles que devuelve getMeters (los tests los fijan; sin fijar, 0). */
  meterLevels: Record<number, number> = {};
  /** Ganancia del fader en dB que el medidor refleja (para tests de balance_mix). */
  meterFollowsFader = true;

  getMeters(): Promise<TrackMeters> {
    return this.#run('getMeters', () => ({
      isPlaying: this.isPlaying,
      tracks: this.#state.tracks.map((track, index) => {
        const base = this.meterLevels[index] ?? 0;
        const fader = track.mixer.volume.value;
        const gain = this.meterFollowsFader && Number.isFinite(fader) ? 10 ** (fader / 20) : 1;
        return { index, name: track.name, level: this.isPlaying ? Math.min(1, base * gain) : 0 };
      }),
      returns: this.#state.returns.map((track, index) => ({ index, name: track.name, level: 0 })),
      master: 0,
    }));
  }

  /** Si un test lo fija, getSessionAudit lo devuelve tal cual; si no, se deriva del estado. */
  audit: SessionAudit | undefined;

  getSessionAudit(): Promise<SessionAudit> {
    return this.#run('getSessionAudit', () => {
      if (this.audit !== undefined) return structuredClone(this.audit);
      const state = this.#state;
      const entry = (
        index: number,
        kind: AuditTrack['kind'],
        source: { name: string; color?: string; mixer: FakeMixer; devices: FakeDevice[] },
        extra: Partial<AuditTrack> = {},
      ): AuditTrack => {
        const value = (parameter: FakeParameter) => ({
          value: parameter.value,
          display: display(parameter, parameter.value),
        });
        return {
          index,
          kind,
          name: source.name,
          color: source.color ?? null,
          isGroup: false,
          groupIndex: null,
          mute: kind === 'master' ? null : source.mixer.mute,
          solo: kind === 'master' ? null : source.mixer.solo,
          inputRouting: { type: null, channel: null },
          outputRouting: { type: kind === 'master' ? null : 'Master', channel: null },
          volume: value(source.mixer.volume),
          pan: value(source.mixer.pan),
          sends: source.mixer.sends.map((send, sendIndex) => ({
            index: sendIndex,
            returnName: state.returns[sendIndex]?.name ?? '',
            ...value(send),
          })),
          devices: source.devices.map((device, deviceIndex) => ({
            index: deviceIndex,
            name: device.name,
            className: device.className,
            isOn: (device.parameters.find((p) => p.name === 'Device On')?.value ?? 1) >= 0.5,
            latencyInSamples: null,
            latencyInMs: null,
          })),
          sessionClips: [],
          arrangementClips: [],
          ...extra,
        };
      };
      return {
        tracks: state.tracks.map((track, index) =>
          entry(index, 'track', track, {
            isGroup: track.type === 'group',
            sessionClips: Object.entries(track.clips)
              .filter(([, clip]) => !clip.isMidi)
              .map(([scene, clip]) => ({
                sceneIndex: Number(scene),
                name: clip.name,
                filePath: null,
                sampleRate: null,
              })),
            arrangementClips: track.arrangement
              .filter((clip) => !clip.isMidi)
              .map((clip, arrangementIndex) => ({
                arrangementIndex,
                name: clip.name,
                startTime: clip.startTime,
                endTime: clip.endTime,
                filePath: null,
                sampleRate: null,
              })),
          }),
        ),
        returns: state.returns.map((track, index) => entry(index, 'return', track)),
        master: entry(0, 'master', {
          name: 'Master',
          mixer: state.master,
          devices: state.masterDevices,
        }),
      };
    });
  }

  undo(): Promise<boolean> {
    return this.#run('undo', () => {
      const previous = this.#undoStack.pop();
      if (previous === undefined) return false;
      this.#state = previous;
      return true;
    });
  }

  #newClip(length: number, name: string, isMidi: boolean): FakeClip {
    return {
      length,
      name,
      notes: [],
      isMidi,
      looping: true,
      loopStart: 0,
      loopEnd: length,
      playing: false,
      envelopes: {},
    };
  }

  #insertTrack(
    type: TrackType,
    defaultName: string,
    options: { index?: number; name?: string },
  ): CreatedTrack {
    const count = this.#state.tracks.length;
    const index = options.index ?? -1;
    if (index > count)
      throw new GatewayError('NOT_FOUND', `index must be -1 or 0..${String(count)}`);
    const track = newTrack(options.name ?? defaultName, type, [], this.#state.returns.length);
    const trackIndex = index === -1 ? count : index;
    this.#state.tracks.splice(trackIndex, 0, track);
    return { trackIndex, name: track.name };
  }

  #loop(clip: FakeClip): ClipLoop {
    return {
      looping: clip.looping,
      loopStart: clip.loopStart,
      loopEnd: clip.loopEnd,
      length: clip.length,
    };
  }

  #mixer(target: MixerTarget): FakeMixer {
    if (target.kind === 'master') return this.#state.master;
    if (target.kind === 'track') return this.#track(target.index).mixer;
    const track = this.#state.returns[target.index];
    if (track === undefined) {
      throw new GatewayError('NOT_FOUND', `return track ${String(target.index)} does not exist`);
    }
    return track.mixer;
  }

  #mixerState(mixer: FakeMixer, kind: MixerTarget['kind']): MixerState {
    return {
      volume: display(mixer.volume, mixer.volume.value),
      pan: display(mixer.pan, mixer.pan.value),
      sends: mixer.sends.map((send, index) => ({
        index,
        returnName: this.#state.returns[index]?.name ?? '',
        level: display(send, send.value),
      })),
      mute: kind === 'master' ? null : mixer.mute,
      solo: kind === 'master' ? null : mixer.solo,
      arm: kind === 'track' ? mixer.arm : null,
    };
  }

  #parameter(trackIndex: number, parameter: ParameterRef): FakeParameter {
    if ('deviceIndex' in parameter) {
      const found = this.#device(trackIndex, parameter.deviceIndex).parameters[
        parameter.parameterIndex
      ];
      if (found === undefined) {
        throw new GatewayError(
          'NOT_FOUND',
          `parameter ${String(parameter.parameterIndex)} does not exist`,
        );
      }
      return found;
    }
    const mixer = this.#track(trackIndex).mixer;
    if (parameter.mixer !== 'send') return parameter.mixer === 'volume' ? mixer.volume : mixer.pan;
    const send = mixer.sends[parameter.sendIndex];
    if (send === undefined) {
      throw new GatewayError('NOT_FOUND', `send ${String(parameter.sendIndex)} does not exist`);
    }
    return send;
  }

  #track(index: number): FakeTrack {
    const track = this.#state.tracks[index];
    if (track === undefined) {
      throw new GatewayError(
        'NOT_FOUND',
        `track ${String(index)} does not exist (the set has ${String(this.#state.tracks.length)} tracks)`,
      );
    }
    return track;
  }

  #host(host: DeviceHost): { devices: FakeDevice[]; label: string } {
    if (typeof host === 'number') {
      return { devices: this.#track(host).devices, label: `track ${String(host)}` };
    }
    if ('master' in host) return { devices: this.#state.masterDevices, label: 'the master track' };
    const track = this.#state.returns[host.returnIndex];
    if (track === undefined) {
      throw new GatewayError(
        'NOT_FOUND',
        `return track ${String(host.returnIndex)} does not exist`,
      );
    }
    return { devices: track.devices, label: `return track ${String(host.returnIndex)}` };
  }

  #hostDevice(host: DeviceHost, deviceIndex: number): FakeDevice {
    const { devices, label } = this.#host(host);
    const device = devices[deviceIndex];
    if (device === undefined) {
      throw new GatewayError(
        'NOT_FOUND',
        `device ${String(deviceIndex)} does not exist on ${label} (it has ${String(devices.length)} devices)`,
      );
    }
    return device;
  }

  #device(trackIndex: number, deviceIndex: number): FakeDevice {
    const track = this.#track(trackIndex);
    const device = track.devices[deviceIndex];
    if (device === undefined) {
      throw new GatewayError(
        'NOT_FOUND',
        `device ${String(deviceIndex)} does not exist on track ${String(trackIndex)} (it has ${String(track.devices.length)} devices)`,
      );
    }
    return device;
  }

  #checkScene(sceneIndex: number): void {
    if (sceneIndex >= this.#state.scenes.length) {
      throw new GatewayError('NOT_FOUND', `scene ${String(sceneIndex)} does not exist`);
    }
  }

  #emptySlot(trackIndex: number, sceneIndex: number): void {
    this.#checkScene(sceneIndex);
    if (this.#track(trackIndex).clips[sceneIndex] !== undefined) {
      throw new GatewayError(
        'BAD_REQUEST',
        `track ${String(trackIndex)}, scene ${String(sceneIndex)} already has a clip`,
      );
    }
  }

  #existingClip(trackIndex: number, sceneIndex: number): FakeClip {
    const track = this.#track(trackIndex);
    this.#checkScene(sceneIndex);
    const clip = track.clips[sceneIndex];
    if (clip === undefined) {
      throw new GatewayError(
        'NOT_FOUND',
        `no clip in track ${String(trackIndex)}, scene ${String(sceneIndex)}`,
      );
    }
    return clip;
  }

  #clipRef(trackIndex: number, ref: ClipRef): FakeClip {
    return typeof ref === 'number'
      ? this.#existingClip(trackIndex, ref)
      : this.#arrangementClip(trackIndex, ref.arrangementIndex);
  }

  #arrangementClip(trackIndex: number, index: number): FakeArrangementClip {
    const clips = this.#track(trackIndex).arrangement;
    const clip = clips[index];
    if (clip === undefined) {
      throw new GatewayError(
        'NOT_FOUND',
        `arrangement clip ${String(index)} does not exist on track ${String(trackIndex)} (it has ${String(clips.length)}; see get_arrangement)`,
      );
    }
    return clip;
  }

  #place(trackIndex: number, clip: FakeClip, start: number): FakeArrangementClip {
    const placed = { ...clip, startTime: start, endTime: start + clip.length, muted: false };
    const clips = this.#track(trackIndex).arrangement;
    clips.push(placed);
    clips.sort((a, b) => a.startTime - b.startTime);
    return placed;
  }

  #midiClip(trackIndex: number, ref: ClipRef): FakeClip {
    const clip = this.#clipRef(trackIndex, ref);
    if (!clip.isMidi) throw new GatewayError('BAD_REQUEST', 'the clip is not a MIDI clip');
    return clip;
  }

  #run<T>(method: string, operation: () => T): Promise<T> {
    this.calls.push(method);
    const failure = this.#failures.get(method);
    if (failure !== undefined) {
      this.#failures.delete(method);
      return Promise.reject(failure);
    }
    // Una excepción dentro del executor se convierte en rechazo.
    return new Promise((resolve) => {
      resolve(operation());
    });
  }

  /** Igual que en Live: cada operación que modifica es un paso de undo (si no falla). */
  #mutate<T>(method: string, operation: () => T): Promise<T> {
    return this.#run(method, () => {
      const snapshot = structuredClone(this.#state);
      try {
        const result = operation();
        this.#undoStack.push(snapshot);
        for (; this.#extraUndoSteps > 0; this.#extraUndoSteps -= 1) {
          this.#undoStack.push(structuredClone(this.#state));
        }
        return result;
      } catch (error) {
        // Si falla a mitad de camino, el set queda como estaba (como un paso de undo vacío).
        this.#state = snapshot;
        throw error;
      }
    });
  }
}

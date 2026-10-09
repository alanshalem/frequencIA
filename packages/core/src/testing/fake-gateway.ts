import type {
  BrowserCategory,
  BrowserItem,
  BrowserResults,
  ClipNotes,
  CreatedClip,
  CreatedTrack,
  DeviceDetail,
  DeviceSummary,
  InsertedDevice,
  Note,
  ParameterChange,
  ParameterTarget,
  SessionInfo,
  TrackType,
} from '../domain/model.js';
import { GatewayError, type AbletonGateway } from '../domain/ports.js';

interface FakeClip {
  length: number;
  name: string;
  notes: Note[];
}

/** Escala del parámetro como dato (el undo usa structuredClone: nada de funciones). */
type Scale = 'switch' | 'freq' | 'db' | 'plain' | 'options';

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

interface FakeTrack {
  name: string;
  type: TrackType;
  color: string;
  devices: FakeDevice[];
  /** scene index → clip */
  clips: Record<number, FakeClip>;
}

interface State {
  tempo: number;
  tracks: FakeTrack[];
}

export interface FakeTrackInit {
  name: string;
  type?: TrackType;
  devices?: string[];
}

const deviceOn = (): FakeParameter => ({
  name: 'Device On',
  value: 1,
  min: 0,
  max: 1,
  scale: 'options',
  options: ['Off', 'On'],
});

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
];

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
      return `${value.toFixed(1)} dB`;
    case 'plain':
      return value.toFixed(2);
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
  const match = /(-?\d+(?:\.\d+)?)\s*(k?hz|db)?/i.exec(text);
  if (match === null) throw new GatewayError('BAD_REQUEST', `'${text}' has no number`);
  const number = Number(match[1]);
  const unit = (match[2] ?? '').toLowerCase();
  if (parameter.scale === 'freq') {
    if (!unit.endsWith('hz'))
      throw new GatewayError('BAD_REQUEST', `'${text}' does not match the parameter units`);
    const hz = unit === 'khz' ? number * 1000 : number;
    return Math.min(1, Math.max(0, Math.log(hz / 20) / Math.log(1000)));
  }
  return Math.min(parameter.max, Math.max(parameter.min, number));
}

/**
 * Live en memoria para tests. Se comporta como el Remote Script en lo que importa:
 * mismos errores (NOT_FOUND / BAD_REQUEST) y un paso de undo por operación.
 */
export class FakeAbletonGateway implements AbletonGateway {
  readonly calls: string[] = [];
  sceneCount: number;
  timeSignature = { numerator: 4, denominator: 4 };
  #state: State;
  #undoStack: State[] = [];
  #failures = new Map<string, GatewayError>();

  constructor(init: { tempo?: number; tracks?: FakeTrackInit[]; scenes?: number } = {}) {
    this.sceneCount = init.scenes ?? 8;
    this.#state = {
      tempo: init.tempo ?? 120,
      tracks: (init.tracks ?? []).map((track) => ({
        name: track.name,
        type: track.type ?? 'midi',
        color: '#FF3636',
        devices: (track.devices ?? []).map((name) => ({
          name,
          className: name,
          parameters: (NATIVE_DEVICES[name] ?? deviceOn)() as FakeParameter[],
        })),
        clips: {},
      })),
    };
  }

  /** La próxima llamada a `method` falla con este error (para tests de errores). */
  failNext(method: keyof AbletonGateway, code: string, message: string): void {
    this.#failures.set(method, new GatewayError(code, message));
  }

  get tempo(): number {
    return this.#state.tempo;
  }

  get trackNames(): string[] {
    return this.#state.tracks.map((track) => track.name);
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

  getSessionInfo(): Promise<SessionInfo> {
    return this.#run('getSessionInfo', () => ({
      tempo: this.#state.tempo,
      timeSignature: { ...this.timeSignature },
      isPlaying: false,
      tracks: this.#state.tracks.map((track, index) => ({
        index,
        name: track.name,
        type: track.type,
        color: track.color,
        groupIndex: null,
        mute: false,
        solo: false,
        arm: track.type === 'group' ? null : false,
        devices: track.devices.map(({ name, className }) => ({ name, className })),
      })),
      returnTracks: [],
      scenes: Array.from({ length: this.sceneCount }, (_, index) => ({
        index,
        name: `Scene ${String(index + 1)}`,
      })),
      selectedTrack: null,
    }));
  }

  setTempo(bpm: number): Promise<number> {
    return this.#mutate('setTempo', () => {
      this.#state.tempo = bpm;
      return bpm;
    });
  }

  createMidiTrack(options: { index?: number; name?: string }): Promise<CreatedTrack> {
    return this.#mutate('createMidiTrack', () => {
      const count = this.#state.tracks.length;
      const index = options.index ?? -1;
      if (index > count)
        throw new GatewayError('NOT_FOUND', `index must be -1 or 0..${String(count)}`);
      const track: FakeTrack = {
        name: options.name ?? 'MIDI',
        type: 'midi',
        color: '#FF3636',
        devices: [],
        clips: {},
      };
      const trackIndex = index === -1 ? count : index;
      this.#state.tracks.splice(trackIndex, 0, track);
      return { trackIndex, name: track.name };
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
      this.#checkScene(options.sceneIndex);
      if (track.clips[options.sceneIndex] !== undefined) {
        throw new GatewayError(
          'BAD_REQUEST',
          `track ${String(options.trackIndex)}, scene ${String(options.sceneIndex)} already has a clip`,
        );
      }
      const clip = {
        length: options.length,
        name: options.name ?? '',
        notes: [...(options.notes ?? [])],
      };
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

  addNotes(trackIndex: number, sceneIndex: number, notes: Note[]): Promise<number> {
    return this.#mutate('addNotes', () => {
      this.#existingClip(trackIndex, sceneIndex).notes.push(...notes);
      return notes.length;
    });
  }

  getClipNotes(trackIndex: number, sceneIndex: number): Promise<ClipNotes> {
    return this.#run('getClipNotes', () => {
      const clip = this.#existingClip(trackIndex, sceneIndex);
      const notes = [...clip.notes].sort((a, b) => a.startTime - b.startTime || a.pitch - b.pitch);
      return { length: clip.length, notes };
    });
  }

  insertDevice(
    trackIndex: number,
    deviceName: string,
    deviceIndex?: number,
  ): Promise<InsertedDevice> {
    return this.#mutate('insertDevice', () => {
      const track = this.#track(trackIndex);
      const factory = NATIVE_DEVICES[deviceName];
      if (factory === undefined) {
        throw new GatewayError(
          'BAD_REQUEST',
          `Live could not insert '${deviceName}': unknown device`,
        );
      }
      const position =
        deviceIndex === undefined || deviceIndex === -1 || deviceIndex > track.devices.length
          ? track.devices.length
          : deviceIndex;
      track.devices.splice(position, 0, {
        name: deviceName,
        className: deviceName,
        parameters: factory(),
      });
      return { trackIndex, deviceIndex: position, name: deviceName, className: deviceName };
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
          (options.category === undefined || item.category === options.category) &&
          words.every((word) => `${item.name} ${item.path}`.toLowerCase().includes(word)),
      ).slice(0, options.limit ?? 20);
      return { items, complete: true };
    });
  }

  loadBrowserItem(
    trackIndex: number,
    uri: string,
  ): Promise<{ loaded: string; devices: DeviceSummary[] }> {
    return this.#mutate('loadBrowserItem', () => {
      const item = BROWSER.find((entry) => entry.uri === uri);
      if (item === undefined)
        throw new GatewayError('NOT_FOUND', 'unknown browser item; search the browser first');
      const track = this.#track(trackIndex);
      const name = item.name.replace(/\.(adg|adv)$/, '');
      const className =
        item.category === 'drums'
          ? 'DrumGroupDevice'
          : item.isDevice
            ? name
            : 'InstrumentGroupDevice';
      track.devices.push({
        name,
        className,
        parameters: (NATIVE_DEVICES[name] ?? deviceOn)() as FakeParameter[],
      });
      return {
        loaded: item.name,
        devices: track.devices.map(({ name: n, className: c }) => ({ name: n, className: c })),
      };
    });
  }

  getDeviceParameters(trackIndex: number, deviceIndex: number): Promise<DeviceDetail> {
    return this.#run('getDeviceParameters', () => {
      const device = this.#device(trackIndex, deviceIndex);
      return {
        trackIndex,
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
    trackIndex: number,
    deviceIndex: number,
    parameterIndex: number,
    target: ParameterTarget,
  ): Promise<ParameterChange> {
    return this.#mutate('setDeviceParameter', () => {
      const parameter = this.#device(trackIndex, deviceIndex).parameters[parameterIndex];
      if (parameter === undefined) {
        throw new GatewayError('BAD_REQUEST', `parameter ${String(parameterIndex)} does not exist`);
      }
      const previousDisplay = display(parameter, parameter.value);
      const value = 'value' in target ? target.value : fromDisplay(parameter, target.displayValue);
      if (value < parameter.min || value > parameter.max) {
        throw new GatewayError(
          'BAD_REQUEST',
          `value must be between ${String(parameter.min)} and ${String(parameter.max)}`,
        );
      }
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

  setDeviceOn(trackIndex: number, deviceIndex: number, on: boolean): Promise<boolean> {
    return this.#mutate('setDeviceOn', () => {
      const parameter = this.#device(trackIndex, deviceIndex).parameters.find(
        (p) => p.name === 'Device On',
      );
      if (parameter === undefined)
        throw new GatewayError('UNSUPPORTED', 'device has no Device On parameter');
      parameter.value = on ? 1 : 0;
      return on;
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
    if (sceneIndex >= this.sceneCount) {
      throw new GatewayError('NOT_FOUND', `scene ${String(sceneIndex)} does not exist`);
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
      const result = operation();
      this.#undoStack.push(snapshot);
      return result;
    });
  }
}

// Modelo de dominio: lo que el resto de la app sabe de un set de Live, sin detalles del protocolo.

export type TrackType = 'midi' | 'audio' | 'group';

export interface DeviceSummary {
  name: string;
  className: string;
}

export interface TrackSummary {
  index: number;
  name: string;
  type: TrackType;
  /** "#RRGGBB" */
  color: string;
  groupIndex: number | null;
  mute: boolean;
  solo: boolean;
  /** null si el track no se puede armar (por ejemplo, un group). */
  arm: boolean | null;
  devices: DeviceSummary[];
}

export interface ReturnTrackSummary {
  index: number;
  name: string;
  color: string;
  mute: boolean;
  solo: boolean;
  devices: DeviceSummary[];
}

export interface SceneSummary {
  index: number;
  name: string;
}

export interface SelectedTrack {
  kind: 'track' | 'return' | 'master';
  index: number | null;
}

export interface TimeSignature {
  numerator: number;
  denominator: number;
}

export interface SessionInfo {
  tempo: number;
  timeSignature: TimeSignature;
  isPlaying: boolean;
  tracks: TrackSummary[];
  returnTracks: ReturnTrackSummary[];
  scenes: SceneSummary[];
  selectedTrack: SelectedTrack | null;
}

/** Nota MIDI. Tiempos en beats (negras), relativos al inicio del clip. */
export interface Note {
  pitch: number;
  startTime: number;
  duration: number;
  velocity: number;
  mute: boolean;
}

export interface ClipNotes {
  length: number;
  notes: Note[];
}

export interface CreatedTrack {
  trackIndex: number;
  name: string;
}

export interface CreatedClip {
  trackIndex: number;
  sceneIndex: number;
  length: number;
  name: string;
  notesAdded: number;
}

/** Dónde está un device: un track (su índice), un return o el master. */
export type DeviceHost = number | { returnIndex: number } | { master: true };

/** Un cambio de parámetro: por índice o por nombre (alias: vale el primero que exista). */
export interface ParameterChangeSpec {
  parameter: number | string[];
  value: ParameterTarget;
  /** Si no existe o el valor no es válido, se saltea en vez de fallar. */
  optional?: boolean;
}

export interface ParameterChanges {
  changed: { name: string; display: string; previousDisplay: string }[];
  skipped: { name: string; reason: string }[];
}

export interface TrackMeters {
  isPlaying: boolean;
  /** Pico de salida en la escala del medidor de Live (0..1). */
  tracks: { index: number; name: string; level: number }[];
  returns: { index: number; name: string; level: number }[];
  master: number;
}

export interface InsertedDevice {
  /** null si el device está en un return o en el master. */
  trackIndex: number | null;
  /** Pasos de undo que registró Live (2 si se insertó con parámetros). */
  undoSteps: number;
  deviceIndex: number;
  name: string;
  className: string;
}

export interface DeviceParameter {
  index: number;
  name: string;
  /** Valor interno (entre min y max). */
  value: number;
  min: number;
  max: number;
  isQuantized: boolean;
  isEnabled: boolean;
  /** Como lo muestra Live: "800 Hz", "-6.0 dB", "Saw". */
  display: string;
  options?: string[];
}

export interface DeviceDetail {
  /** null si el device está en un return o en el master. */
  trackIndex: number | null;
  deviceIndex: number;
  name: string;
  className: string;
  parameters: DeviceParameter[];
}

export type ParameterTarget = { value: number } | { displayValue: string };

export interface ParameterChange {
  parameterIndex: number;
  name: string;
  value: number;
  display: string;
  previousDisplay: string;
}

export type BrowserCategory =
  'instruments' | 'drums' | 'sounds' | 'audio_effects' | 'midi_effects' | 'user_library';

export interface BrowserItem {
  name: string;
  uri: string;
  category: BrowserCategory;
  /** Carpetas dentro de la categoría, por ejemplo "Operator/Bass". */
  path: string;
  isDevice: boolean;
}

export interface BrowserResults {
  items: BrowserItem[];
  /** false si el índice del browser todavía se está armando. */
  complete: boolean;
}

export interface MixerSend {
  index: number;
  returnName: string;
  /** Como lo muestra Live: "-12.0 dB", "-inf dB". */
  level: string;
}

/** Mixer de un track, return o master, como lo muestra Live. null = no aplica (master). */
export interface MixerState {
  volume: string;
  pan: string;
  sends: MixerSend[];
  mute: boolean | null;
  solo: boolean | null;
  arm: boolean | null;
}

export type MixerTarget =
  { kind: 'track'; index: number } | { kind: 'return'; index: number } | { kind: 'master' };

export interface MixerChanges {
  /** Como en Live: "-6 dB", "0 dB", "-inf dB". */
  volume?: string;
  /** -1 (izquierda) .. 1 (derecha). */
  pan?: number;
  sends?: { index: number; level: string }[];
  mute?: boolean;
  solo?: boolean;
  arm?: boolean;
}

export interface TrackDetail {
  index: number;
  name: string;
  type: TrackType;
  mixer: MixerState;
  devices: { index: number; name: string; className: string; isOn: boolean | null }[];
  clips: {
    sceneIndex: number;
    name: string;
    length: number;
    isMidi: boolean;
    isPlaying: boolean;
  }[];
  arrangementClips: { name: string; startTime: number; endTime: number }[];
}

export interface ClipLoop {
  looping: boolean;
  loopStart: number;
  loopEnd: number;
  length: number;
}

export interface ClipDetail extends ClipLoop {
  trackIndex: number;
  /** Uno de los dos: el clip está en un slot de Session o en el Arrangement. */
  sceneIndex: number | null;
  arrangementIndex: number | null;
  name: string;
  isMidi: boolean;
  startMarker: number;
  endMarker: number;
  isPlaying: boolean;
  /** null en clips de audio. */
  noteCount: number | null;
}

/**
 * Un clip existente: un número es la escena (Session View); `arrangementIndex` es su posición
 * en la lista de clips del Arrangement del track, ordenada por inicio (ver getArrangement).
 */
export type ClipRef = number | { arrangementIndex: number };

export type DocumentView = 'arrangement' | 'session';

export interface ArrangementClip {
  arrangementIndex: number;
  name: string;
  /** Beats desde el inicio del Arrangement. */
  startTime: number;
  endTime: number;
  isMidi: boolean;
  muted: boolean;
}

export interface ArrangementLoop {
  enabled: boolean;
  start: number;
  length: number;
}

export interface ArrangementState {
  songLength: number;
  currentTime: number;
  loop: ArrangementLoop;
  /** null si Live no dice cuál está al frente. */
  view: DocumentView | null;
  cuePoints: { name: string; time: number }[];
  tracks: { trackIndex: number; name: string; clips: ArrangementClip[] }[];
}

/** Vista, posición y loop del Arrangement (no son pasos de undo). */
export interface ArrangementChanges {
  view?: DocumentView;
  time?: number;
  loopEnabled?: boolean;
  loopStart?: number;
  loopLength?: number;
  /** Vuelve a reproducir el Arrangement en los tracks que tocan clips de Session. */
  backToArrangement?: true;
}

export interface CreatedArrangementClip {
  trackIndex: number;
  arrangementIndex: number;
  startTime: number;
  endTime: number;
  name: string;
  notesAdded: number;
}

/** Un parámetro automatizable: de un device o del mixer del track. */
export type ParameterRef =
  | { deviceIndex: number; parameterIndex: number }
  | { mixer: 'volume' | 'pan' }
  | { mixer: 'send'; sendIndex: number };

export interface EnvelopePoint {
  /** Beats desde el inicio del clip. */
  time: number;
  value: ParameterTarget;
}

export interface EnvelopeWritten {
  parameter: string;
  steps: number;
  /** Valor del primer y del último punto, como lo muestra Live. */
  first: string;
  last: string;
  /**
   * Solo en clips del Arrangement (que se rearman pasando por Session): cuántas envolventes de
   * otros parámetros se conservaron; null si Live no dejó leerlas.
   */
  keptEnvelopes?: number | null;
}

/** Beats (negras) por compás según el compás del set. 6/8 → 3. */
export function beatsPerBar({ numerator, denominator }: TimeSignature): number {
  return (numerator * 4) / denominator;
}

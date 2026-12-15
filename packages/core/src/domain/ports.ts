import type {
  ArrangementChanges,
  ArrangementState,
  BrowserCategory,
  BrowserResults,
  ClipDetail,
  ClipLoop,
  ClipNotes,
  ClipRef,
  CreatedArrangementClip,
  CreatedClip,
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
  ArrangementLoop,
  DocumentView,
  TrackDetail,
  TrackMeters,
} from './model.js';

/** Routing como lo muestra Live (display names); null si esa versión no lo expone. */
export interface AuditRouting {
  type: string | null;
  channel: string | null;
}

/** Un valor del mixer: el float del LOM y el texto que muestra Live. */
export interface AuditValue {
  value: number | null;
  display: string | null;
}

export interface AuditDevice {
  index: number;
  name: string;
  className: string;
  isOn: boolean | null;
  /** null si el device no expone latencia en esta versión de Live. */
  latencyInSamples: number | null;
  latencyInMs: number | null;
}

export interface AuditClip {
  name: string;
  filePath: string | null;
  sampleRate: number | null;
}

/** Track, return o master del audit. */
export interface AuditTrack {
  index: number;
  kind: 'track' | 'return' | 'master';
  name: string;
  /** "#RRGGBB" */
  color: string | null;
  isGroup: boolean;
  groupIndex: number | null;
  mute: boolean | null;
  solo: boolean | null;
  inputRouting: AuditRouting;
  outputRouting: AuditRouting;
  volume: AuditValue;
  pan: AuditValue;
  sends: (AuditValue & { index: number; returnName: string })[];
  devices: AuditDevice[];
  /** Solo clips de audio. */
  sessionClips: (AuditClip & { sceneIndex: number })[];
  arrangementClips: (AuditClip & {
    arrangementIndex: number;
    startTime: number;
    endTime: number;
  })[];
}

export interface SessionAudit {
  tracks: AuditTrack[];
  returns: AuditTrack[];
  master: AuditTrack;
}

/**
 * Puerto hacia Live. Implementaciones: ableton-bridge (TCP real) y FakeAbletonGateway (tests).
 * Los errores se reportan como GatewayError.
 */
export interface AbletonGateway {
  getSessionInfo(): Promise<SessionInfo>;
  setTempo(bpm: number): Promise<number>;
  createMidiTrack(options: { index?: number; name?: string }): Promise<CreatedTrack>;
  renameTrack(trackIndex: number, name: string): Promise<string>;
  /** "#RRGGBB". Devuelve el color que quedó (Live lo ajusta a su paleta). */
  setTrackColor(trackIndex: number, color: string): Promise<string>;
  createMidiClip(options: {
    trackIndex: number;
    sceneIndex: number;
    /** En beats. */
    length: number;
    name?: string;
    /** Si vienen, se agregan en el mismo paso de undo que la creación del clip. */
    notes?: Note[];
  }): Promise<CreatedClip>;
  /** Devuelve cuántas notas agregó. */
  addNotes(trackIndex: number, clip: ClipRef, notes: Note[]): Promise<number>;
  getClipNotes(trackIndex: number, clip: ClipRef): Promise<ClipNotes>;
  /**
   * Device nativo por nombre ("Operator") en un track, return o el master. deviceIndex omitido
   * = al final. `parameters` se aplican en el mismo paso de undo; los que no existen se saltean.
   */
  insertDevice(
    host: DeviceHost,
    deviceName: string,
    deviceIndex?: number,
    parameters?: ParameterChangeSpec[],
  ): Promise<InsertedDevice & Partial<ParameterChanges>>;
  searchBrowser(
    query: string,
    options?: { category?: BrowserCategory; limit?: number },
  ): Promise<BrowserResults>;
  /**
   * `deviceIndex`: dónde queda el device en la cadena (más allá del final = al final). Si Live no
   * puede moverlo, el resultado trae la posición real en `deviceIndex`.
   */
  loadBrowserItem(
    trackIndex: number,
    uri: string,
    options?: { deviceIndex?: number },
  ): Promise<{ loaded: string; deviceIndex?: number; devices: DeviceSummary[] }>;
  /** Borra un device de un track, return o master (un paso de undo). */
  deleteDevice(
    host: DeviceHost,
    deviceIndex: number,
  ): Promise<{ name: string; deviceCount: number }>;
  getDeviceParameters(host: DeviceHost, deviceIndex: number): Promise<DeviceDetail>;
  setDeviceParameter(
    host: DeviceHost,
    deviceIndex: number,
    parameterIndex: number,
    target: ParameterTarget,
  ): Promise<ParameterChange>;
  setDeviceOn(host: DeviceHost, deviceIndex: number, on: boolean): Promise<boolean>;
  /**
   * Varios parámetros en un solo paso de undo. Si un cambio no opcional falla no se aplica
   * ninguno (BAD_REQUEST); los opcionales que fallan se saltean y se informan.
   */
  setDeviceParameters(
    host: DeviceHost,
    deviceIndex: number,
    changes: ParameterChangeSpec[],
  ): Promise<ParameterChanges & { name: string }>;
  /** Sidechain de un compresor desde otro track (null = apagado). Prenderlo son 2 pasos de undo. */
  setSidechain(
    trackIndex: number,
    deviceIndex: number,
    sourceTrackIndex: number | null,
  ): Promise<{ name: string; source: string | null; enabled: boolean; undoSteps: number }>;
  /** Niveles de salida en este momento (solo dicen algo mientras Live reproduce). */
  getMeters(): Promise<TrackMeters>;
  /** Auditoría técnica de solo lectura: routing, mixer, latencia de devices y clips de audio. */
  getSessionAudit(): Promise<SessionAudit>;
  setTimeSignature(signature: TimeSignature): Promise<TimeSignature>;
  /** Transporte de Live (no es un paso de undo). */
  /**
   * Arranca desde el marcador de inicio, como Play en Live. Para tocar desde un compás: arrancar
   * y después setArrangement({ time }), que salta enseguida.
   */
  setPlayback(playing: boolean): Promise<boolean>;
  createScene(options: { index?: number; name?: string }): Promise<{
    sceneIndex: number;
    name: string;
  }>;
  /** Lanza una escena (no es un paso de undo). */
  fireScene(sceneIndex: number): Promise<void>;
  createAudioTrack(options: { index?: number; name?: string }): Promise<CreatedTrack>;
  createReturnTrack(options: { name?: string }): Promise<{ returnIndex: number; name: string }>;
  deleteTrack(trackIndex: number): Promise<{ deleted: string; trackCount: number }>;
  getTrack(trackIndex: number): Promise<TrackDetail>;
  /** Todos los cambios en un solo paso de undo; si uno es inválido, no se aplica ninguno. */
  setMixer(target: MixerTarget, changes: MixerChanges): Promise<MixerState>;
  getClip(trackIndex: number, clip: ClipRef): Promise<ClipDetail>;
  /** Reemplaza todas las notas del clip (lista vacía = borrarlas). Un paso de undo. */
  replaceNotes(
    trackIndex: number,
    clip: ClipRef,
    notes: Note[],
  ): Promise<{ removed: number; added: number }>;
  setClipLoop(
    trackIndex: number,
    clip: ClipRef,
    loop: { looping?: boolean; loopStart?: number; loopEnd?: number },
  ): Promise<ClipLoop>;
  /** Lanza / para clips (no son pasos de undo). */
  fireClip(trackIndex: number, sceneIndex: number): Promise<void>;
  stopClip(trackIndex: number): Promise<void>;
  /** Copia un clip (de Session o del Arrangement) al Arrangement en `time` beats. */
  duplicateClipToArrangement(
    trackIndex: number,
    clip: ClipRef,
    time: number,
  ): Promise<{ startTime: number; endTime: number }>;
  /** Clip de audio desde un archivo (ruta absoluta), en un slot o en el Arrangement. */
  createAudioClip(
    trackIndex: number,
    filePath: string,
    at: { sceneIndex: number } | { time: number },
  ): Promise<{ name: string; length: number }>;
  /** Reemplaza la automatización del parámetro en el clip (rampas lineales entre puntos). */
  setClipEnvelope(
    trackIndex: number,
    clip: ClipRef,
    parameter: ParameterRef,
    points: EnvelopePoint[],
    step?: number,
  ): Promise<EnvelopeWritten>;
  /** Devuelve el nombre del parámetro. */
  clearClipEnvelope(trackIndex: number, clip: ClipRef, parameter: ParameterRef): Promise<string>;
  /**
   * Carga un archivo en un Simpler del track MIDI (lo inserta si no hay). Live registra la
   * carga como un paso de undo aparte: devuelve cuántos pasos agregó (2).
   */
  loadSample(
    trackIndex: number,
    filePath: string,
    options?: { oneShot?: boolean },
  ): Promise<{ deviceIndex: number; sample: string; undoSteps: number }>;
  /**
   * Drum Rack con un pad (chain + Simpler) por sample, al final del track MIDI. Live 12.3+;
   * si no se puede, falla con UNSUPPORTED sin tocar el set.
   */
  buildDrumRack(
    trackIndex: number,
    pads: { filePath: string; note: number; name?: string; chokeGroup?: number }[],
  ): Promise<{
    deviceIndex: number;
    pads: { note: number; name: string; sample: string }[];
    undoSteps: number;
  }>;
  /**
   * Clip MIDI vacío (o con notas, en el mismo paso de undo) en el Arrangement, en `time` beats.
   * Falla con BAD_REQUEST si se superpone con otro clip del track: nunca pisa nada.
   */
  createArrangementClip(options: {
    trackIndex: number;
    time: number;
    length: number;
    name?: string;
    notes?: Note[];
  }): Promise<CreatedArrangementClip>;
  getArrangement(): Promise<ArrangementState>;
  deleteArrangementClip(
    trackIndex: number,
    arrangementIndex: number,
  ): Promise<{ deleted: string; startTime: number; endTime: number }>;
  setArrangement(changes: ArrangementChanges): Promise<{
    view: DocumentView | null;
    currentTime: number;
    loop: ArrangementLoop;
  }>;
  /** Deshace el último paso de undo de Live. false si no había nada. */
  undo(): Promise<boolean>;
}

/**
 * Error de una operación sobre Live. `code` sigue los códigos del protocolo
 * (BAD_REQUEST, NOT_FOUND, UNSUPPORTED, TIMEOUT, ...) o los del cliente (CONNECTION, ...).
 */
export class GatewayError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'GatewayError';
    this.code = code;
  }
}

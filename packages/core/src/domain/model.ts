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

/** Beats (negras) por compás según el compás del set. 6/8 → 3. */
export function beatsPerBar({ numerator, denominator }: TimeSignature): number {
  return (numerator * 4) / denominator;
}

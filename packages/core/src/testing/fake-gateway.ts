import type {
  ClipNotes,
  CreatedClip,
  CreatedTrack,
  DeviceSummary,
  Note,
  SessionInfo,
  TrackType,
} from '../domain/model.js';
import { GatewayError, type AbletonGateway } from '../domain/ports.js';

interface FakeClip {
  length: number;
  name: string;
  notes: Note[];
}

interface FakeTrack {
  name: string;
  type: TrackType;
  color: string;
  devices: DeviceSummary[];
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
        devices: (track.devices ?? []).map((name) => ({ name, className: name })),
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
        devices: track.devices,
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

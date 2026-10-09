import {
  GatewayError,
  type AbletonGateway,
  type ClipNotes,
  type CreatedClip,
  type CreatedTrack,
  type Note,
  type SessionInfo,
} from '@frequencia/core';

import type { AbletonClient } from './client.js';
import { AbletonError } from './errors.js';
import type { CommandParams } from './protocol/commands.js';

type Caller = Pick<AbletonClient, 'call'>;

/** Implementación real del puerto AbletonGateway sobre el cliente TCP. */
export class BridgeAbletonGateway implements AbletonGateway {
  readonly #client: Caller;

  constructor(client: Caller) {
    this.#client = client;
  }

  async getSessionInfo(): Promise<SessionInfo> {
    const info = await this.#call(() => this.#client.call('get_session_info', {}));
    return {
      tempo: info.tempo,
      timeSignature: info.time_signature,
      isPlaying: info.is_playing,
      tracks: info.tracks.map((track) => ({
        index: track.index,
        name: track.name,
        type: track.type,
        color: track.color,
        groupIndex: track.group_index,
        mute: track.mute,
        solo: track.solo,
        arm: track.arm,
        devices: track.devices.map((device) => ({
          name: device.name,
          className: device.class_name,
        })),
      })),
      returnTracks: info.return_tracks.map((track) => ({
        index: track.index,
        name: track.name,
        color: track.color,
        mute: track.mute,
        solo: track.solo,
        devices: track.devices.map((device) => ({
          name: device.name,
          className: device.class_name,
        })),
      })),
      scenes: info.scenes,
      selectedTrack: info.selected_track,
    };
  }

  async setTempo(bpm: number): Promise<number> {
    return (await this.#call(() => this.#client.call('set_tempo', { tempo: bpm }))).tempo;
  }

  async createMidiTrack(options: { index?: number; name?: string }): Promise<CreatedTrack> {
    const created = await this.#call(() => this.#client.call('create_midi_track', options));
    return { trackIndex: created.track_index, name: created.name };
  }

  async createMidiClip(options: {
    trackIndex: number;
    sceneIndex: number;
    length: number;
    name?: string;
    notes?: Note[];
  }): Promise<CreatedClip> {
    const params: CommandParams<'create_midi_clip'> = {
      track_index: options.trackIndex,
      scene_index: options.sceneIndex,
      length: options.length,
      ...(options.name === undefined ? {} : { name: options.name }),
      ...(options.notes === undefined || options.notes.length === 0
        ? {}
        : { notes: options.notes.map(toWireNote) }),
    };
    const created = await this.#call(() => this.#client.call('create_midi_clip', params));
    return {
      trackIndex: created.track_index,
      sceneIndex: created.scene_index,
      length: created.length,
      name: created.name,
      notesAdded: created.notes_added,
    };
  }

  async addNotes(trackIndex: number, sceneIndex: number, notes: Note[]): Promise<number> {
    const result = await this.#call(() =>
      this.#client.call('add_notes', {
        track_index: trackIndex,
        scene_index: sceneIndex,
        notes: notes.map(toWireNote),
      }),
    );
    return result.added;
  }

  async getClipNotes(trackIndex: number, sceneIndex: number): Promise<ClipNotes> {
    const clip = await this.#call(() =>
      this.#client.call('get_clip_notes', { track_index: trackIndex, scene_index: sceneIndex }),
    );
    return {
      length: clip.length,
      notes: clip.notes.map((note) => ({
        pitch: note.pitch,
        startTime: note.start_time,
        duration: note.duration,
        velocity: note.velocity,
        mute: note.mute,
      })),
    };
  }

  async undo(): Promise<boolean> {
    return (await this.#call(() => this.#client.call('undo', {}))).undone;
  }

  async #call<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof AbletonError) throw new GatewayError(error.code, error.message);
      throw error;
    }
  }
}

function toWireNote(note: Note): CommandParams<'add_notes'>['notes'][number] {
  return {
    pitch: note.pitch,
    start_time: note.startTime,
    duration: note.duration,
    velocity: note.velocity,
    mute: note.mute,
  };
}

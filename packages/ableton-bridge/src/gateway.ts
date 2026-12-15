import {
  GatewayError,
  type AbletonGateway,
  type ArrangementChanges,
  type ArrangementLoop,
  type ArrangementState,
  type BrowserCategory,
  type BrowserResults,
  type ClipDetail,
  type ClipLoop,
  type ClipNotes,
  type ClipRef,
  type CreatedArrangementClip,
  type CreatedClip,
  type DocumentView,
  type CreatedTrack,
  type DeviceDetail,
  type DeviceHost,
  type DeviceSummary,
  type EnvelopePoint,
  type EnvelopeWritten,
  type InsertedDevice,
  type MixerChanges,
  type MixerState,
  type MixerTarget,
  type Note,
  type ParameterChange,
  type ParameterChanges,
  type ParameterChangeSpec,
  type ParameterRef,
  type ParameterTarget,
  type AuditTrack,
  type SessionAudit,
  type SessionInfo,
  type TimeSignature,
  type TrackDetail,
  type TrackMeters,
} from '@frequencia/core';

import type { AbletonClient } from './client.js';
import { AbletonError } from './errors.js';
import type { CommandParams, CommandResult } from './protocol/commands.js';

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

  async addNotes(trackIndex: number, clip: ClipRef, notes: Note[]): Promise<number> {
    const result = await this.#call(() =>
      this.#client.call('add_notes', {
        ...toWireClip(trackIndex, clip),
        notes: notes.map(toWireNote),
      }),
    );
    return result.added;
  }

  async getClipNotes(trackIndex: number, clip: ClipRef): Promise<ClipNotes> {
    const result = await this.#call(() =>
      this.#client.call('get_clip_notes', toWireClip(trackIndex, clip)),
    );
    return {
      length: result.length,
      notes: result.notes.map((note) => ({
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

  async renameTrack(trackIndex: number, name: string): Promise<string> {
    const result = await this.#call(() =>
      this.#client.call('rename_track', { track_index: trackIndex, name }),
    );
    return result.name;
  }

  async setTrackColor(trackIndex: number, color: string): Promise<string> {
    const result = await this.#call(() =>
      this.#client.call('set_track_color', { track_index: trackIndex, color }),
    );
    return result.color;
  }

  async insertDevice(
    host: DeviceHost,
    deviceName: string,
    deviceIndex?: number,
    parameters?: ParameterChangeSpec[],
  ): Promise<InsertedDevice & Partial<ParameterChanges>> {
    const result = await this.#call(() =>
      this.#client.call('insert_device', {
        ...toWireHost(host),
        device_name: deviceName,
        ...(deviceIndex === undefined ? {} : { device_index: deviceIndex }),
        ...(parameters === undefined || parameters.length === 0
          ? {}
          : { parameters: parameters.map(toWireChange) }),
      }),
    );
    return {
      trackIndex: result.track_index,
      deviceIndex: result.device_index,
      name: result.name,
      className: result.class_name,
      undoSteps: result.undo_steps ?? 1,
      ...(result.changed === undefined ? {} : { changed: result.changed.map(fromWireChanged) }),
      ...(result.skipped === undefined ? {} : { skipped: result.skipped }),
    };
  }

  async searchBrowser(
    query: string,
    options: { category?: BrowserCategory; limit?: number } = {},
  ): Promise<BrowserResults> {
    const result = await this.#call(() =>
      this.#client.call('browser_search', { query, ...options }),
    );
    return {
      items: result.items.map((item) => ({
        name: item.name,
        uri: item.uri,
        category: item.category,
        path: item.path,
        isDevice: item.is_device,
      })),
      complete: result.complete,
    };
  }

  async loadBrowserItem(
    trackIndex: number,
    uri: string,
    options: { deviceIndex?: number } = {},
  ): Promise<{ loaded: string; deviceIndex?: number; devices: DeviceSummary[] }> {
    const result = await this.#call(() =>
      this.#client.call('load_browser_item', {
        track_index: trackIndex,
        uri,
        ...(options.deviceIndex === undefined ? {} : { device_index: options.deviceIndex }),
      }),
    );
    return {
      loaded: result.loaded,
      ...(result.device_index === undefined ? {} : { deviceIndex: result.device_index }),
      devices: result.devices.map((device) => ({
        name: device.name,
        className: device.class_name,
      })),
    };
  }

  async getDeviceParameters(host: DeviceHost, deviceIndex: number): Promise<DeviceDetail> {
    const result = await this.#call(() =>
      this.#client.call('get_device_parameters', {
        ...toWireHost(host),
        device_index: deviceIndex,
      }),
    );
    return {
      trackIndex: result.track_index,
      deviceIndex: result.device_index,
      name: result.name,
      className: result.class_name,
      parameters: result.parameters.map((parameter) => ({
        index: parameter.index,
        name: parameter.name,
        value: parameter.value,
        min: parameter.min,
        max: parameter.max,
        isQuantized: parameter.is_quantized,
        isEnabled: parameter.is_enabled,
        display: parameter.display,
        ...(parameter.options === undefined ? {} : { options: parameter.options }),
      })),
    };
  }

  async setDeviceParameter(
    host: DeviceHost,
    deviceIndex: number,
    parameterIndex: number,
    target: ParameterTarget,
  ): Promise<ParameterChange> {
    const result = await this.#call(() =>
      this.#client.call('set_device_parameter', {
        ...toWireHost(host),
        device_index: deviceIndex,
        parameter_index: parameterIndex,
        ...('value' in target ? { value: target.value } : { display_value: target.displayValue }),
      }),
    );
    return {
      parameterIndex: result.parameter_index,
      name: result.name,
      value: result.value,
      display: result.display,
      previousDisplay: result.previous_display,
    };
  }

  async deleteDevice(
    host: DeviceHost,
    deviceIndex: number,
  ): Promise<{ name: string; deviceCount: number }> {
    const result = await this.#call(() =>
      this.#client.call('delete_device', { ...toWireHost(host), device_index: deviceIndex }),
    );
    return { name: result.name, deviceCount: result.device_count };
  }

  async setDeviceOn(host: DeviceHost, deviceIndex: number, on: boolean): Promise<boolean> {
    const result = await this.#call(() =>
      this.#client.call('set_device_on', { ...toWireHost(host), device_index: deviceIndex, on }),
    );
    return result.on;
  }

  async setDeviceParameters(
    host: DeviceHost,
    deviceIndex: number,
    changes: ParameterChangeSpec[],
  ): Promise<ParameterChanges & { name: string }> {
    const result = await this.#call(() =>
      this.#client.call('set_device_parameters', {
        ...toWireHost(host),
        device_index: deviceIndex,
        changes: changes.map(toWireChange),
      }),
    );
    return {
      name: result.name,
      changed: result.changed.map(fromWireChanged),
      skipped: result.skipped,
    };
  }

  async setSidechain(
    trackIndex: number,
    deviceIndex: number,
    sourceTrackIndex: number | null,
  ): Promise<{ name: string; source: string | null; enabled: boolean; undoSteps: number }> {
    const result = await this.#call(() =>
      this.#client.call('set_sidechain', {
        track_index: trackIndex,
        device_index: deviceIndex,
        source_track_index: sourceTrackIndex,
      }),
    );
    return {
      name: result.name,
      source: result.source,
      enabled: result.enabled,
      undoSteps: result.undo_steps ?? 1,
    };
  }

  async getMeters(): Promise<TrackMeters> {
    const result = await this.#call(() => this.#client.call('get_meters', {}));
    return {
      isPlaying: result.is_playing,
      tracks: result.tracks,
      returns: result.returns,
      master: result.master,
    };
  }

  async getSessionAudit(): Promise<SessionAudit> {
    const result = await this.#call(() => this.#client.call('get_session_audit', {}));
    return {
      tracks: result.tracks.map(fromAuditEntry),
      returns: result.returns.map(fromAuditEntry),
      master: fromAuditEntry(result.master),
    };
  }

  async setTimeSignature(signature: TimeSignature): Promise<TimeSignature> {
    const { numerator, denominator } = signature;
    return this.#call(() => this.#client.call('set_time_signature', { numerator, denominator }));
  }

  async setPlayback(playing: boolean): Promise<boolean> {
    return (await this.#call(() => this.#client.call('set_playback', { playing }))).playing;
  }

  async createScene(options: {
    index?: number;
    name?: string;
  }): Promise<{ sceneIndex: number; name: string }> {
    const created = await this.#call(() => this.#client.call('create_scene', options));
    return { sceneIndex: created.scene_index, name: created.name };
  }

  async fireScene(sceneIndex: number): Promise<void> {
    await this.#call(() => this.#client.call('fire_scene', { scene_index: sceneIndex }));
  }

  async createAudioTrack(options: { index?: number; name?: string }): Promise<CreatedTrack> {
    const created = await this.#call(() => this.#client.call('create_audio_track', options));
    return { trackIndex: created.track_index, name: created.name };
  }

  async createReturnTrack(options: {
    name?: string;
  }): Promise<{ returnIndex: number; name: string }> {
    const created = await this.#call(() => this.#client.call('create_return_track', options));
    return { returnIndex: created.return_index, name: created.name };
  }

  async deleteTrack(trackIndex: number): Promise<{ deleted: string; trackCount: number }> {
    const result = await this.#call(() =>
      this.#client.call('delete_track', { track_index: trackIndex }),
    );
    return { deleted: result.deleted, trackCount: result.track_count };
  }

  async getTrack(trackIndex: number): Promise<TrackDetail> {
    const track = await this.#call(() =>
      this.#client.call('get_track', { track_index: trackIndex }),
    );
    return {
      index: track.index,
      name: track.name,
      type: track.type,
      mixer: fromWireMixer(track.mixer),
      devices: track.devices.map((device) => ({
        index: device.index,
        name: device.name,
        className: device.class_name,
        isOn: device.is_on,
      })),
      clips: track.clips.map((clip) => ({
        sceneIndex: clip.scene_index,
        name: clip.name,
        length: clip.length,
        isMidi: clip.is_midi,
        isPlaying: clip.is_playing,
      })),
      arrangementClips: track.arrangement_clips.map((clip) => ({
        name: clip.name,
        startTime: clip.start_time,
        endTime: clip.end_time,
      })),
    };
  }

  async setMixer(target: MixerTarget, changes: MixerChanges): Promise<MixerState> {
    const params: CommandParams<'set_mixer'> = {
      ...(target.kind === 'track' ? { track_index: target.index } : {}),
      ...(target.kind === 'return' ? { return_index: target.index } : {}),
      ...(target.kind === 'master' ? { master: true } : {}),
      ...changes,
    };
    return fromWireMixer(await this.#call(() => this.#client.call('set_mixer', params)));
  }

  async getClip(trackIndex: number, ref: ClipRef): Promise<ClipDetail> {
    const clip = await this.#call(() => this.#client.call('get_clip', toWireClip(trackIndex, ref)));
    return {
      trackIndex: clip.track_index,
      sceneIndex: clip.scene_index,
      arrangementIndex: clip.arrangement_index,
      name: clip.name,
      length: clip.length,
      isMidi: clip.is_midi,
      looping: clip.looping,
      loopStart: clip.loop_start,
      loopEnd: clip.loop_end,
      startMarker: clip.start_marker,
      endMarker: clip.end_marker,
      isPlaying: clip.is_playing,
      noteCount: clip.note_count,
    };
  }

  async replaceNotes(
    trackIndex: number,
    clip: ClipRef,
    notes: Note[],
  ): Promise<{ removed: number; added: number }> {
    return this.#call(() =>
      this.#client.call('replace_notes', {
        ...toWireClip(trackIndex, clip),
        notes: notes.map(toWireNote),
      }),
    );
  }

  async setClipLoop(
    trackIndex: number,
    clip: ClipRef,
    loop: { looping?: boolean; loopStart?: number; loopEnd?: number },
  ): Promise<ClipLoop> {
    const result = await this.#call(() =>
      this.#client.call('set_clip_loop', {
        ...toWireClip(trackIndex, clip),
        ...(loop.looping === undefined ? {} : { looping: loop.looping }),
        ...(loop.loopStart === undefined ? {} : { loop_start: loop.loopStart }),
        ...(loop.loopEnd === undefined ? {} : { loop_end: loop.loopEnd }),
      }),
    );
    return {
      looping: result.looping,
      loopStart: result.loop_start,
      loopEnd: result.loop_end,
      length: result.length,
    };
  }

  async fireClip(trackIndex: number, sceneIndex: number): Promise<void> {
    await this.#call(() =>
      this.#client.call('fire_clip', { track_index: trackIndex, scene_index: sceneIndex }),
    );
  }

  async stopClip(trackIndex: number): Promise<void> {
    await this.#call(() => this.#client.call('stop_clip', { track_index: trackIndex }));
  }

  async duplicateClipToArrangement(
    trackIndex: number,
    clip: ClipRef,
    time: number,
  ): Promise<{ startTime: number; endTime: number }> {
    const result = await this.#call(() =>
      this.#client.call('duplicate_clip_to_arrangement', {
        ...toWireClip(trackIndex, clip),
        time,
      }),
    );
    return { startTime: result.start_time, endTime: result.end_time };
  }

  async createAudioClip(
    trackIndex: number,
    filePath: string,
    at: { sceneIndex: number } | { time: number },
  ): Promise<{ name: string; length: number }> {
    const result = await this.#call(() =>
      this.#client.call('create_audio_clip', {
        track_index: trackIndex,
        file_path: filePath,
        ...('sceneIndex' in at ? { scene_index: at.sceneIndex } : { time: at.time }),
      }),
    );
    return { name: result.name, length: result.length };
  }

  async setClipEnvelope(
    trackIndex: number,
    clip: ClipRef,
    parameter: ParameterRef,
    points: EnvelopePoint[],
    step?: number,
  ): Promise<EnvelopeWritten> {
    const result = await this.#call(() =>
      this.#client.call('set_clip_envelope', {
        ...toWireClip(trackIndex, clip),
        parameter: toWireParameter(parameter),
        points: points.map((point) => ({
          time: point.time,
          ...('value' in point.value
            ? { value: point.value.value }
            : { display_value: point.value.displayValue }),
        })),
        ...(step === undefined ? {} : { step }),
      }),
    );
    return {
      parameter: result.parameter,
      steps: result.steps,
      first: result.first,
      last: result.last,
      ...(result.kept_envelopes === undefined ? {} : { keptEnvelopes: result.kept_envelopes }),
    };
  }

  async clearClipEnvelope(
    trackIndex: number,
    clip: ClipRef,
    parameter: ParameterRef,
  ): Promise<string> {
    const result = await this.#call(() =>
      this.#client.call('clear_clip_envelope', {
        ...toWireClip(trackIndex, clip),
        parameter: toWireParameter(parameter),
      }),
    );
    return result.parameter;
  }

  async createArrangementClip(options: {
    trackIndex: number;
    time: number;
    length: number;
    name?: string;
    notes?: Note[];
  }): Promise<CreatedArrangementClip> {
    const created = await this.#call(() =>
      this.#client.call('create_arrangement_clip', {
        track_index: options.trackIndex,
        time: options.time,
        length: options.length,
        ...(options.name === undefined ? {} : { name: options.name }),
        ...(options.notes === undefined || options.notes.length === 0
          ? {}
          : { notes: options.notes.map(toWireNote) }),
      }),
    );
    return {
      trackIndex: created.track_index,
      arrangementIndex: created.arrangement_index,
      startTime: created.start_time,
      endTime: created.end_time,
      name: created.name,
      notesAdded: created.notes_added,
    };
  }

  async getArrangement(): Promise<ArrangementState> {
    const result = await this.#call(() => this.#client.call('get_arrangement', {}));
    return {
      songLength: result.song_length,
      currentTime: result.current_time,
      loop: result.loop,
      view: result.view,
      cuePoints: result.cue_points,
      tracks: result.tracks.map((track) => ({
        trackIndex: track.track_index,
        name: track.name,
        clips: track.clips.map((clip) => ({
          arrangementIndex: clip.arrangement_index,
          name: clip.name,
          startTime: clip.start_time,
          endTime: clip.end_time,
          isMidi: clip.is_midi,
          muted: clip.muted,
        })),
      })),
    };
  }

  async deleteArrangementClip(
    trackIndex: number,
    arrangementIndex: number,
  ): Promise<{ deleted: string; startTime: number; endTime: number }> {
    const result = await this.#call(() =>
      this.#client.call('delete_arrangement_clip', {
        track_index: trackIndex,
        arrangement_index: arrangementIndex,
      }),
    );
    return { deleted: result.deleted, startTime: result.start_time, endTime: result.end_time };
  }

  async setArrangement(
    changes: ArrangementChanges,
  ): Promise<{ view: DocumentView | null; currentTime: number; loop: ArrangementLoop }> {
    const result = await this.#call(() =>
      this.#client.call('set_arrangement', {
        ...(changes.view === undefined ? {} : { view: changes.view }),
        ...(changes.time === undefined ? {} : { time: changes.time }),
        ...(changes.loopEnabled === undefined ? {} : { loop_enabled: changes.loopEnabled }),
        ...(changes.loopStart === undefined ? {} : { loop_start: changes.loopStart }),
        ...(changes.loopLength === undefined ? {} : { loop_length: changes.loopLength }),
        ...(changes.backToArrangement === undefined ? {} : { back_to_arrangement: true }),
      }),
    );
    return { view: result.view, currentTime: result.current_time, loop: result.loop };
  }

  async buildDrumRack(
    trackIndex: number,
    pads: { filePath: string; note: number; name?: string; chokeGroup?: number }[],
  ): Promise<{
    deviceIndex: number;
    pads: { note: number; name: string; sample: string }[];
    undoSteps: number;
  }> {
    const result = await this.#call(() =>
      this.#client.call('build_drum_rack', {
        track_index: trackIndex,
        pads: pads.map((pad) => ({
          file_path: pad.filePath,
          note: pad.note,
          ...(pad.name === undefined ? {} : { name: pad.name }),
          ...(pad.chokeGroup === undefined ? {} : { choke_group: pad.chokeGroup }),
        })),
      }),
    );
    return { deviceIndex: result.device_index, pads: result.pads, undoSteps: result.undo_steps };
  }

  async loadSample(
    trackIndex: number,
    filePath: string,
    options: { oneShot?: boolean } = {},
  ): Promise<{ deviceIndex: number; sample: string; undoSteps: number }> {
    const result = await this.#call(() =>
      this.#client.call('load_sample', {
        track_index: trackIndex,
        file_path: filePath,
        ...(options.oneShot === undefined ? {} : { one_shot: options.oneShot }),
      }),
    );
    return {
      deviceIndex: result.device_index,
      sample: result.sample,
      undoSteps: result.undo_steps,
    };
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

function toWireHost(host: DeviceHost): {
  track_index?: number;
  return_index?: number;
  master?: true;
} {
  if (typeof host === 'number') return { track_index: host };
  return 'returnIndex' in host ? { return_index: host.returnIndex } : { master: true };
}

function toWireChange(
  change: ParameterChangeSpec,
): CommandParams<'set_device_parameters'>['changes'][number] {
  return {
    ...(typeof change.parameter === 'number'
      ? { parameter_index: change.parameter }
      : { names: change.parameter }),
    ...('value' in change.value
      ? { value: change.value.value }
      : { display_value: change.value.displayValue }),
    ...(change.optional === true ? { optional: true } : {}),
  };
}

function fromWireChanged(
  change: CommandResult<'set_device_parameters'>['changed'][number],
): ParameterChanges['changed'][number] {
  return { name: change.name, display: change.display, previousDisplay: change.previous_display };
}

function toWireClip(
  trackIndex: number,
  clip: ClipRef,
): { track_index: number; scene_index?: number; arrangement_index?: number } {
  return typeof clip === 'number'
    ? { track_index: trackIndex, scene_index: clip }
    : { track_index: trackIndex, arrangement_index: clip.arrangementIndex };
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

function fromWireMixer(mixer: CommandResult<'set_mixer'>): MixerState {
  return {
    volume: mixer.volume,
    pan: mixer.pan,
    sends: mixer.sends.map((send) => ({
      index: send.index,
      returnName: send.return_name,
      level: send.level,
    })),
    mute: mixer.mute,
    solo: mixer.solo,
    arm: mixer.arm,
  };
}

function toWireParameter(parameter: ParameterRef): CommandParams<'set_clip_envelope'>['parameter'] {
  if ('deviceIndex' in parameter) {
    return { device_index: parameter.deviceIndex, parameter_index: parameter.parameterIndex };
  }
  return parameter.mixer === 'send'
    ? { mixer: 'send', send_index: parameter.sendIndex }
    : { mixer: parameter.mixer };
}

function fromAuditEntry(entry: CommandResult<'get_session_audit'>['master']): AuditTrack {
  return {
    index: entry.index,
    kind: entry.kind,
    name: entry.name,
    color: entry.color,
    isGroup: entry.is_group,
    groupIndex: entry.group_index,
    mute: entry.mute,
    solo: entry.solo,
    inputRouting: entry.input_routing,
    outputRouting: entry.output_routing,
    volume: entry.volume,
    pan: entry.pan,
    sends: entry.sends.map((send) => ({
      index: send.index,
      returnName: send.return_name,
      value: send.value,
      display: send.display,
    })),
    devices: entry.devices.map((device) => ({
      index: device.index,
      name: device.name,
      className: device.class_name,
      isOn: device.is_on,
      latencyInSamples: device.latency_in_samples,
      latencyInMs: device.latency_in_ms,
    })),
    sessionClips: entry.session_clips.map((clip) => ({
      sceneIndex: clip.scene_index,
      name: clip.name,
      filePath: clip.file_path,
      sampleRate: clip.sample_rate,
    })),
    arrangementClips: entry.arrangement_clips.map((clip) => ({
      arrangementIndex: clip.arrangement_index,
      startTime: clip.start_time,
      endTime: clip.end_time,
      name: clip.name,
      filePath: clip.file_path,
      sampleRate: clip.sample_rate,
    })),
  };
}

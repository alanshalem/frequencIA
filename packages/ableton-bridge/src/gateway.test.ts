import { GatewayError } from '@frequencia/core';
import { describe, expect, it } from 'vitest';

import type { AbletonClient } from './client.js';
import { AbletonError } from './errors.js';
import { BridgeAbletonGateway } from './gateway.js';

type Call = Pick<AbletonClient, 'call'>['call'];

function gatewayAnswering(answer: (cmd: string, params: unknown) => unknown): {
  gateway: BridgeAbletonGateway;
  sent: { cmd: string; params: unknown }[];
} {
  const sent: { cmd: string; params: unknown }[] = [];
  const call = ((cmd: string, params: unknown) => {
    sent.push({ cmd, params });
    return new Promise((resolve) => {
      resolve(answer(cmd, params) as never);
    });
  }) as Call;
  return { gateway: new BridgeAbletonGateway({ call }), sent };
}

describe('BridgeAbletonGateway', () => {
  it('maps session info from wire snake_case to the domain model', async () => {
    const { gateway } = gatewayAnswering(() => ({
      tempo: 124,
      time_signature: { numerator: 4, denominator: 4 },
      is_playing: true,
      tracks: [
        {
          index: 0,
          name: 'Kick',
          type: 'midi',
          color: '#FF0000',
          group_index: null,
          mute: false,
          solo: true,
          arm: false,
          devices: [{ name: 'Drum Rack', class_name: 'DrumGroupDevice' }],
        },
      ],
      return_tracks: [],
      scenes: [{ index: 0, name: 'Intro' }],
      selected_track: { kind: 'master', index: null },
    }));

    await expect(gateway.getSessionInfo()).resolves.toEqual({
      tempo: 124,
      timeSignature: { numerator: 4, denominator: 4 },
      isPlaying: true,
      tracks: [
        {
          index: 0,
          name: 'Kick',
          type: 'midi',
          color: '#FF0000',
          groupIndex: null,
          mute: false,
          solo: true,
          arm: false,
          devices: [{ name: 'Drum Rack', className: 'DrumGroupDevice' }],
        },
      ],
      returnTracks: [],
      scenes: [{ index: 0, name: 'Intro' }],
      selectedTrack: { kind: 'master', index: null },
    });
  });

  it('maps get_session_audit from wire snake_case, keeping nulls', async () => {
    const wire = {
      index: 0,
      kind: 'track',
      name: 'Kick',
      color: null,
      is_group: false,
      group_index: 2,
      mute: false,
      solo: false,
      input_routing: { type: 'Ext. In', channel: null },
      output_routing: { type: 'No Output', channel: '' },
      volume: { value: 0.85, display: '0.0 dB' },
      pan: { value: 0, display: 'C' },
      sends: [{ index: 0, return_name: 'A', value: 0, display: '-inf dB' }],
      devices: [
        {
          index: 0,
          name: 'Limiter',
          class_name: 'Limiter',
          is_on: true,
          latency_in_samples: 128,
          latency_in_ms: null,
        },
      ],
      session_clips: [{ scene_index: 1, name: 'k', file_path: '/a/k.wav', sample_rate: 48000 }],
      arrangement_clips: [
        {
          arrangement_index: 0,
          name: 'k',
          start_time: 4,
          end_time: 8,
          file_path: null,
          sample_rate: null,
        },
      ],
    };
    const { gateway, sent } = gatewayAnswering(() => ({
      tracks: [wire],
      returns: [],
      master: { ...wire, kind: 'master', mute: null, solo: null },
    }));

    const audit = await gateway.getSessionAudit();

    expect(sent).toEqual([{ cmd: 'get_session_audit', params: {} }]);
    expect(audit.tracks[0]).toEqual({
      index: 0,
      kind: 'track',
      name: 'Kick',
      color: null,
      isGroup: false,
      groupIndex: 2,
      mute: false,
      solo: false,
      inputRouting: { type: 'Ext. In', channel: null },
      outputRouting: { type: 'No Output', channel: '' },
      volume: { value: 0.85, display: '0.0 dB' },
      pan: { value: 0, display: 'C' },
      sends: [{ index: 0, returnName: 'A', value: 0, display: '-inf dB' }],
      devices: [
        {
          index: 0,
          name: 'Limiter',
          className: 'Limiter',
          isOn: true,
          latencyInSamples: 128,
          latencyInMs: null,
        },
      ],
      sessionClips: [{ sceneIndex: 1, name: 'k', filePath: '/a/k.wav', sampleRate: 48000 }],
      arrangementClips: [
        {
          arrangementIndex: 0,
          name: 'k',
          startTime: 4,
          endTime: 8,
          filePath: null,
          sampleRate: null,
        },
      ],
    });
    expect(audit.returns).toEqual([]);
    expect(audit.master.kind).toBe('master');
    expect(audit.master.mute).toBeNull();
  });

  it('sends clip notes in one create_midi_clip command (one undo step)', async () => {
    const { gateway, sent } = gatewayAnswering(() => ({
      track_index: 1,
      scene_index: 0,
      length: 4,
      name: 'beat',
      notes_added: 1,
    }));
    const created = await gateway.createMidiClip({
      trackIndex: 1,
      sceneIndex: 0,
      length: 4,
      name: 'beat',
      notes: [{ pitch: 36, startTime: 0, duration: 0.25, velocity: 120, mute: false }],
    });
    expect(sent).toEqual([
      {
        cmd: 'create_midi_clip',
        params: {
          track_index: 1,
          scene_index: 0,
          length: 4,
          name: 'beat',
          notes: [{ pitch: 36, start_time: 0, duration: 0.25, velocity: 120, mute: false }],
        },
      },
    ]);
    expect(created).toEqual({
      trackIndex: 1,
      sceneIndex: 0,
      length: 4,
      name: 'beat',
      notesAdded: 1,
    });
  });

  it('omits empty notes so the clip is created plain', async () => {
    const { gateway, sent } = gatewayAnswering(() => ({
      track_index: 0,
      scene_index: 0,
      length: 4,
      name: '',
      notes_added: 0,
    }));
    await gateway.createMidiClip({ trackIndex: 0, sceneIndex: 0, length: 4, notes: [] });
    expect(sent[0]?.params).toEqual({ track_index: 0, scene_index: 0, length: 4 });
  });

  it('turns AbletonError into GatewayError with the same code', async () => {
    const { gateway } = gatewayAnswering(() => {
      throw new AbletonError('NOT_FOUND', 'track 9 does not exist');
    });
    const error = await gateway.undo().catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(GatewayError);
    expect(error).toMatchObject({ code: 'NOT_FOUND', message: 'track 9 does not exist' });
  });
});

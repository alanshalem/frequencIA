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

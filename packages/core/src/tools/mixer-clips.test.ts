import { describe, expect, it } from 'vitest';

import { midiToNoteName } from '../domain/music/notes.js';
import { FakeAbletonGateway, type FakeTrackInit } from '../testing/fake-gateway.js';
import { panValue, sendIndex } from './definitions/mixer.js';
import { createProducerRegistry } from './index.js';
import type { ToolContext, ToolOutcome } from './tool.js';

const registry = createProducerRegistry();

function setup(tracks: FakeTrackInit[] = [{ name: 'Bass', devices: ['Operator'] }]) {
  const gateway = new FakeAbletonGateway({ tracks });
  const ctx: ToolContext = { gateway, newSeed: () => 7 };
  const run = (name: string, input: unknown): Promise<ToolOutcome> => {
    const tool = registry.get(name);
    if (tool === undefined) throw new Error(`no tool ${name}`);
    return tool.execute(ctx, input);
  };
  const ok = async (name: string, input: unknown): Promise<Record<string, unknown>> => {
    const outcome = await run(name, input);
    if (!outcome.ok) throw new Error(`${name}: ${outcome.error.message}`);
    return outcome.output as Record<string, unknown>;
  };
  const fail = async (name: string, input: unknown): Promise<{ code: string; message: string }> => {
    const outcome = await run(name, input);
    if (outcome.ok) throw new Error(`${name} should fail`);
    return outcome.error;
  };
  const clipWith = async (pitches: [number, number][], length = 16) => {
    await gateway.createMidiClip({
      trackIndex: 0,
      sceneIndex: 0,
      length,
      notes: pitches.map(([pitch, startTime]) => ({
        pitch,
        startTime,
        duration: 0.25,
        velocity: 100,
        mute: false,
      })),
    });
  };
  return { gateway, ok, fail, clipWith };
}

describe('set, transport and scenes', () => {
  it('changes the time signature as one undo step', async () => {
    const { gateway, ok } = setup();
    expect(await ok('set_time_signature', { numerator: 6, denominator: 8 })).toEqual({
      time_signature: '6/8',
    });
    await ok('undo', {});
    expect(gateway.timeSignature).toEqual({ numerator: 4, denominator: 4 });
  });

  it('plays, stops and launches scenes without undo steps', async () => {
    const { gateway, ok, clipWith } = setup();
    await clipWith([[45, 0]]);
    expect(await ok('transport', { action: 'fire_scene', scene_index: 0 })).toEqual({
      fired_scene: 0,
    });
    expect(gateway.isPlaying && gateway.clip(0, 0)?.playing).toBe(true);
    await ok('transport', { action: 'stop_track', track_index: 0 });
    expect(gateway.clip(0, 0)?.playing).toBe(false);
    await ok('transport', { action: 'fire_clip', track_index: 0, scene_index: 0 });
    expect(await ok('transport', { action: 'stop' })).toEqual({ playing: false });
    expect(gateway.isPlaying).toBe(false);
    expect(await ok('undo', {})).toEqual({ undone: true }); // deshace el clip, no la reproducción
  });

  it('explains what each transport action needs', async () => {
    const { fail } = setup();
    expect((await fail('transport', { action: 'fire_clip', track_index: 0 })).message).toBe(
      'fire_clip needs scene_index',
    );
  });

  it('creates named scenes', async () => {
    const { gateway, ok } = setup();
    expect(await ok('create_scene', { name: 'Drop' })).toEqual({ scene_index: 8, name: 'Drop' });
    expect(gateway.sceneCount).toBe(9);
  });
});

describe('tracks', () => {
  it('creates audio and return tracks; returns add a send to every track', async () => {
    const { gateway, ok } = setup();
    expect(await ok('create_track', { type: 'audio', name: 'Vox' })).toEqual({
      track_index: 1,
      name: 'Vox',
    });
    expect(await ok('create_track', { type: 'return', name: 'Reverb' })).toEqual({
      return_index: 0,
      name: 'Reverb',
    });
    const track = await ok('get_track', { track_index: 0 });
    expect(track.mixer).toEqual({
      volume: '0.0 dB',
      pan: 'C',
      sends: [{ send: 'Reverb', level: '-inf dB' }],
    });
    expect(gateway.returnNames).toEqual(['Reverb']);
  });

  it('deleting tracks and Arrangement clips needs approval; Ctrl+Z brings the track back', async () => {
    const { gateway, ok } = setup([{ name: 'Drums' }, { name: 'Bass' }]);
    expect(registry.get('delete_track')?.destructive).toBe(true);
    expect(
      registry
        .list()
        .filter((tool) => tool.destructive)
        .map((tool) => tool.name),
    ).toEqual(['delete_track', 'delete_arrangement_clip', 'remove_probes']);
    expect(await ok('delete_track', { track_index: 0 })).toEqual({
      deleted: 'Drums',
      tracks_left: 1,
    });
    await ok('undo', {});
    expect(gateway.trackNames).toEqual(['Drums', 'Bass']);
  });

  it('get_track lists devices, clips and arrangement clips compactly', async () => {
    const { ok, clipWith } = setup();
    await clipWith([[45, 0]]);
    await ok('duplicate_clip_to_arrangement', { track_index: 0, scene_index: 0, start_bar: 5 });
    await ok('set_device_on', { track_index: 0, device_index: 0, on: false });
    const track = await ok('get_track', { track_index: 0 });
    expect(track.devices).toEqual([{ index: 0, name: 'Operator', off: true }]);
    expect(track.clips).toEqual([{ scene_index: 0, name: '', length_beats: 16 }]);
    expect(track.arrangement_clips).toEqual([{ name: '', start_beat: 16, end_beat: 32 }]);
  });
});

describe('set_mixer', () => {
  it('takes dB numbers, pan like Live and sends by return name in one undo step', async () => {
    const { gateway, ok } = setup();
    await ok('create_track', { type: 'return', name: 'A-Reverb' });
    await ok('create_track', { type: 'return', name: 'B-Delay' });
    const result = await ok('set_mixer', {
      track_index: 0,
      volume: -6,
      pan: '25L',
      sends: [{ send: 'delay', level: -12 }],
      mute: true,
    });
    expect(result).toEqual({
      target: 'track 0',
      volume: '-6.0 dB',
      pan: '25L',
      sends: [
        { send: 'A-Reverb', level: '-inf dB' },
        { send: 'B-Delay', level: '-12.0 dB' },
      ],
      mute: true,
    });
    await ok('undo', {});
    const track = await gateway.getTrack(0);
    expect(track.mixer.volume).toBe('0.0 dB');
  });

  it('sets the master and return tracks', async () => {
    const { ok } = setup();
    await ok('create_track', { type: 'return' });
    expect(await ok('set_mixer', { master: true, volume: '-inf' })).toMatchObject({
      target: 'master',
      volume: '-inf dB',
    });
    expect(await ok('set_mixer', { return_index: 0, solo: true })).toMatchObject({ solo: true });
  });

  it('explains bad targets and values', async () => {
    const { fail } = setup();
    expect((await fail('set_mixer', { volume: 0 })).message).toContain('exactly one of');
    expect((await fail('set_mixer', { track_index: 0, pan: 80 })).message).toContain('-50');
    expect(
      (await fail('set_mixer', { track_index: 0, sends: [{ send: 'Reverb', level: 0 }] })).message,
    ).toContain('no return track matches "Reverb" (returns: none)');
    expect((await fail('set_mixer', { master: true, mute: true })).message).toContain('master');
  });

  it('parses pan and send names', () => {
    expect([panValue(-50), panValue('C'), panValue('30r'), panValue(' 10 L')]).toEqual([
      -1, 0, 0.6, -0.2,
    ]);
    expect(() => panValue('left')).toThrow(/25L/);
    // Como los mandan los modelos: número como texto o con comillas de más.
    expect([panValue('-18'), panValue('"18L"'), panValue("'C'"), panValue('0')]).toEqual([
      -0.36, -0.36, 0, 0,
    ]);
    expect(() => panValue('-60')).toThrow(/between -50/);
    const returns = [
      { index: 0, name: 'A-Reverb', color: '', mute: false, solo: false, devices: [] },
      { index: 1, name: 'B-Reverb Long', color: '', mute: false, solo: false, devices: [] },
    ];
    expect([sendIndex(1, returns), sendIndex('b', returns), sendIndex('long', returns)]).toEqual([
      1, 1, 1,
    ]);
    expect(() => sendIndex('reverb', returns)).toThrow(/several/);
  });
});

describe('clips', () => {
  it('reads a clip and changes its loop', async () => {
    const { ok, fail, clipWith } = setup();
    await clipWith([[45, 0]]);
    expect(await ok('get_clip', { track_index: 0, scene_index: 0 })).toMatchObject({
      name: '',
      type: 'midi',
      length_beats: 16,
      looping: true,
      loop_start: 0,
      loop_end: 16,
      note_count: 1,
      notes: [{ pitch: 45, name: 'A1', start: 0, duration: 0.25, velocity: 100 }],
    });
    expect(await ok('set_clip_loop', { track_index: 0, scene_index: 0, loop_end: 8 })).toEqual({
      looping: true,
      loop_start: 0,
      loop_end: 8,
      length_beats: 8,
    });
    expect((await fail('set_clip_loop', { track_index: 0, scene_index: 0 })).message).toContain(
      'pass looping',
    );
  });

  it('lays out a clip in the Arrangement from a bar, repeated', async () => {
    const { gateway, ok, clipWith } = setup();
    await clipWith([[45, 0]]);
    expect(
      await ok('duplicate_clip_to_arrangement', {
        track_index: 0,
        scene_index: 0,
        start_bar: 9,
        repeat: 2,
      }),
    ).toEqual({ track_index: 0, copies: 2, from_bar: 9, to_bar: 17, undo_steps: 2 });
    expect(gateway.arrangement(0).map((clip) => clip.startTime)).toEqual([32, 48]);
  });

  it('creates audio clips from files in Session or Arrangement', async () => {
    const { gateway, ok, fail } = setup([{ name: 'Loops', type: 'audio' }]);
    expect(
      await ok('create_audio_clip', {
        track_index: 0,
        file_path: '/samples/Break 120.wav',
        scene_index: 0,
      }),
    ).toEqual({ track_index: 0, name: 'Break 120', length_beats: 8 });
    await ok('create_audio_clip', {
      track_index: 0,
      file_path: 'C:/samples/Vox.wav',
      start_bar: 3,
    });
    expect(gateway.arrangement(0)[0]?.startTime).toBe(8);
    expect(
      (await fail('create_audio_clip', { track_index: 0, file_path: '/samples/Break 120.wav' }))
        .message,
    ).toContain('exactly one of scene_index or start_bar');
    expect(
      (await fail('create_audio_clip', { track_index: 0, file_path: '/nope.wav', start_bar: 1 }))
        .message,
    ).toContain('file not found');
  });

  it('replaces the notes of a clip', async () => {
    const { gateway, ok, clipWith } = setup();
    await clipWith([[45, 0]]);
    const result = await ok('add_notes', {
      track_index: 0,
      scene_index: 0,
      replace: true,
      notes: [
        { pitch: 'A1', start: 0, duration: 1 },
        { pitch: 'C2', start: 1, duration: 1 },
      ],
    });
    expect(result).toEqual({ removed: 1, added: 2 });
    expect(gateway.clip(0, 0)?.notes.map((note) => midiToNoteName(note.pitch))).toEqual([
      'A1',
      'C2',
    ]);
  });
});

describe('editing clips', () => {
  it('transposes and quantizes as one undo step, and explains bad requests', async () => {
    const { gateway, ok, fail, clipWith } = setup();
    await clipWith([
      [45, 0.07],
      [48, 0.98],
    ]);
    expect(await ok('transform_clip', { track_index: 0, transpose: 12, quantize: '1/16' })).toEqual(
      { notes: 2, transposed: 12, quantized: '1/16 at 100%' },
    );
    expect(gateway.clip(0, 0)?.notes.map((note) => [note.pitch, note.startTime])).toEqual([
      [57, 0],
      [60, 1],
    ]);
    await ok('undo', {});
    expect(gateway.clip(0, 0)?.notes.map((note) => [note.pitch, note.startTime])).toEqual([
      [45, 0.07],
      [48, 0.98],
    ]);
    expect((await fail('transform_clip', { track_index: 0 })).message).toContain('pass transpose');
    await ok('transform_clip', { track_index: 0, transpose: 48 });
    expect((await fail('transform_clip', { track_index: 0, transpose: 48 })).message).toContain(
      'out of 0..127',
    );
  });

  it('humanize is reproducible with the seed', async () => {
    const first = setup();
    const second = setup();
    for (const { clipWith } of [first, second]) {
      await clipWith([
        [36, 0],
        [36, 1],
        [36, 2],
      ]);
    }
    const result = await first.ok('transform_clip', { track_index: 0, humanize_ms: 10 });
    expect(result).toEqual({ notes: 3, humanize_seed: 7 });
    await second.ok('transform_clip', { track_index: 0, humanize_ms: 10, seed: 7 });
    expect(first.gateway.clip(0, 0)?.notes).toEqual(second.gateway.clip(0, 0)?.notes);
    expect(first.gateway.clip(0, 0)?.notes.map((note) => note.startTime)).not.toEqual([0, 1, 2]);
  });

  it('writes a Euclidean rhythm into a new clip, then layers another one', async () => {
    const { gateway, ok, fail } = setup([{ name: 'Perc', devices: ['Drum Rack'] }]);
    const tresillo = await ok('write_euclidean_rhythm', {
      track_index: 0,
      pitch: 'C1',
      pulses: 3,
      steps: 8,
      bars: 1,
    });
    expect(tresillo).toEqual({ pattern: 'x..x..x.', notes_added: 6, clip: 'created' });
    expect(gateway.clip(0, 0)?.name).toBe('E(3,8) C1');
    const hats = await ok('write_euclidean_rhythm', {
      track_index: 0,
      pitch: 'F#1',
      pulses: 4,
      steps: 16,
      rotation: 2,
    });
    expect(hats).toMatchObject({ notes_added: 4, clip: 'added to the existing clip' });
    // Con el resto de azar del groove (±3 ms) quedan cerca de la grilla, no clavadas.
    const starts = gateway
      .clip(0, 0)
      ?.notes.filter((note) => note.pitch === 42)
      .map((n) => n.startTime);
    expect(starts).toHaveLength(4);
    [0.5, 1.5, 2.5, 3.5].forEach((beat, i) => {
      expect(starts?.[i]).toBeCloseTo(beat, 1);
    });
    expect(
      (await fail('write_euclidean_rhythm', { track_index: 0, pitch: 36, pulses: 9, steps: 8 }))
        .message,
    ).toContain('cannot exceed steps');
  });
});

describe('clip automation', () => {
  it('writes a filter sweep on a device parameter found by name', async () => {
    const { gateway, ok, clipWith } = setup();
    await clipWith([[45, 0]], 4);
    const result = await ok('write_clip_automation', {
      track_index: 0,
      device_index: 0,
      parameter: 'filter',
      points: [
        { beat: 0, value: '200 Hz' },
        { beat: 4, value: '8 kHz' },
      ],
      resolution: '1/4',
    });
    expect(result).toEqual({
      parameter: 'Filter Freq',
      points: 2,
      from: '200.0 Hz',
      to: '8.00 kHz',
    });
    const steps = gateway.clip(0, 0)?.envelopes['0:1'] ?? [];
    expect(steps.map((step) => step.start)).toEqual([0, 1, 2, 3]);
  });

  it('automates the mixer: volume in dB, pan like Live and sends by name', async () => {
    const { gateway, ok, clipWith } = setup();
    await ok('create_track', { type: 'return', name: 'A-Reverb' });
    await clipWith([[45, 0]], 4);
    await ok('write_clip_automation', {
      track_index: 0,
      mixer: 'volume',
      points: [
        { beat: 0, value: -24 },
        { beat: 4, value: 0 },
      ],
    });
    await ok('write_clip_automation', {
      track_index: 0,
      mixer: 'pan',
      points: [{ beat: 0, value: '50L' }],
    });
    await ok('write_clip_automation', {
      track_index: 0,
      mixer: 'send',
      send: 'reverb',
      points: [{ beat: 2, value: '-6 dB' }],
    });
    const envelopes = gateway.clip(0, 0)?.envelopes ?? {};
    expect(Object.keys(envelopes).sort()).toEqual(['pan', 'send:0', 'volume']);
    expect(envelopes.pan?.[0]?.value).toBe(-1);
    expect(
      await ok('write_clip_automation', { track_index: 0, mixer: 'pan', clear: true }),
    ).toEqual({ cleared: 'Track Panning' });
    expect(Object.keys(gateway.clip(0, 0)?.envelopes ?? {})).not.toContain('pan');
  });

  it('explains how to name the target', async () => {
    const { fail, clipWith } = setup();
    await clipWith([[45, 0]], 4);
    const point = [{ beat: 0, value: 1 }];
    expect((await fail('write_clip_automation', { track_index: 0, points: point })).message).toBe(
      'pass device_index + parameter, or mixer',
    );
    expect((await fail('write_clip_automation', { track_index: 0, mixer: 'pan' })).message).toBe(
      'pass points, or clear: true to remove the automation',
    );
    expect(
      (await fail('write_clip_automation', { track_index: 0, mixer: 'send', points: point }))
        .message,
    ).toContain('needs send');
    expect(
      (
        await fail('write_clip_automation', {
          track_index: 0,
          mixer: 'volume',
          points: [{ beat: 9, value: 0 }],
        })
      ).message,
    ).toContain('past the clip end');
  });
});

describe('chord voicings', () => {
  it('writes open voicings for pads', async () => {
    const { gateway, ok } = setup([{ name: 'Pads' }]);
    await ok('write_chord_progression', {
      track_index: 0,
      key: 'C',
      scale: 'major',
      progression: ['I'],
      bars: 1,
      voicing: 'open',
    });
    expect(gateway.clip(0, 0)?.notes.map((note) => midiToNoteName(note.pitch))).toEqual([
      'C3',
      'G3',
      'E4',
    ]);
  });
});

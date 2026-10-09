import { describe, expect, it } from 'vitest';

import { FakeAbletonGateway, type FakeTrackInit } from '../testing/fake-gateway.js';
import { createProducerRegistry } from './index.js';
import type { ToolContext, ToolOutcome } from './tool.js';

const registry = createProducerRegistry();

function setup(
  tracks: FakeTrackInit[] = [
    { name: 'Drums', devices: ['Drum Rack'] },
    { name: 'Keys', devices: ['Operator'] },
  ],
) {
  const gateway = new FakeAbletonGateway({ tracks });
  const ctx: ToolContext = { gateway, newSeed: () => 7 };
  const run = (name: string, input: unknown): Promise<ToolOutcome> => {
    const tool = registry.get(name);
    if (tool === undefined) throw new Error(`no tool ${name}`);
    return tool.execute(ctx, input);
  };
  const ok = async (name: string, input: unknown = {}): Promise<Record<string, unknown>> => {
    const outcome = await run(name, input);
    if (!outcome.ok) throw new Error(`${name}: ${outcome.error.message}`);
    return outcome.output as Record<string, unknown>;
  };
  const fail = async (name: string, input: unknown): Promise<string> => {
    const outcome = await run(name, input);
    if (outcome.ok) throw new Error(`${name} should fail`);
    return outcome.error.message;
  };
  const sessionClip = (trackIndex: number, sceneIndex: number, bars: number) =>
    gateway.createMidiClip({
      trackIndex,
      sceneIndex,
      length: bars * 4,
      name: `T${String(trackIndex)}S${String(sceneIndex)}`,
      notes: [{ pitch: 36, startTime: 0, duration: 1, velocity: 100, mute: false }],
    });
  return { gateway, ok, fail, sessionClip };
}

const startTimes = (gateway: FakeAbletonGateway, track: number): number[] =>
  gateway.arrangement(track).map((clip) => clip.startTime);

describe('writing in the Arrangement', () => {
  it('music tools write a new clip at start_bar instead of a Session slot', async () => {
    const { gateway, ok } = setup();
    const drums = await ok('write_drum_pattern', {
      track_index: 0,
      style: 'house',
      bars: 4,
      start_bar: 17,
    });
    expect(drums).toMatchObject({ track_index: 0, start_bar: 17, arrangement_clip: 0 });
    expect(drums).not.toHaveProperty('scene_index');
    expect(gateway.clip(0, 0)).toBeUndefined();
    expect(gateway.arrangement(0)[0]).toMatchObject({ startTime: 64, endTime: 80 });

    await ok('write_chord_progression', {
      track_index: 1,
      key: 'A',
      progression: ['i', 'VI'],
      bars: 2,
      start_bar: 1,
    });
    const bass = await ok('write_bassline', {
      track_index: 1,
      key: 'A',
      follow_chords_from: { track_index: 1, arrangement_clip: 0 },
      bars: 2,
      start_bar: 3,
    });
    expect(bass).toMatchObject({ start_bar: 3, arrangement_clip: 1, chords: ['Am', 'F'] });
    expect(
      await ok('create_midi_clip', { track_index: 1, start_bar: 9, bars: 2, name: 'Fill' }),
    ).toEqual({ track_index: 1, start_bar: 9, arrangement_clip: 2, bars: 2, length_beats: 8 });
  });

  it('never writes over an Arrangement clip', async () => {
    const { gateway, ok, fail } = setup();
    await ok('create_midi_clip', { track_index: 0, start_bar: 1, bars: 8 });
    const message = await fail('write_drum_pattern', {
      track_index: 0,
      style: 'techno',
      start_bar: 5,
    });
    expect(message).toContain('overlaps arrangement clip 0');
    expect(gateway.arrangement(0)).toHaveLength(1);
  });

  it('edits Arrangement clips by arrangement_clip', async () => {
    const { gateway, ok } = setup();
    await ok('create_midi_clip', { track_index: 1, start_bar: 5, bars: 1 });
    const ref = { track_index: 1, arrangement_clip: 0 };
    await ok('add_notes', { ...ref, notes: [{ pitch: 'C3', start: 0, duration: 1 }] });
    await ok('transform_clip', { ...ref, transpose: 12 });
    expect(await ok('get_clip', ref)).toMatchObject({
      length_beats: 4,
      notes: [{ pitch: 72, name: 'C4' }],
    });
    await ok('set_clip_loop', { ...ref, loop_end: 2 });
    await ok('write_clip_automation', {
      ...ref,
      device_index: 0,
      parameter: 'Filter Freq',
      points: [{ beat: 0, value: 0.2 }],
    });
    expect(gateway.arrangement(1)[0]?.envelopes).toHaveProperty('0:1');
    expect(gateway.clip(1, 0)).toBeUndefined();
  });

  it('layers a Euclidean rhythm on the Arrangement clip that starts at start_bar', async () => {
    const { gateway, ok } = setup();
    const first = await ok('write_euclidean_rhythm', {
      track_index: 0,
      pitch: 36,
      pulses: 4,
      start_bar: 3,
    });
    expect(first.clip).toBe('created');
    const second = await ok('write_euclidean_rhythm', {
      track_index: 0,
      pitch: 42,
      pulses: 3,
      steps: 8,
      start_bar: 3,
    });
    expect(second.clip).toBe('added to the existing clip');
    expect(gateway.arrangement(0)).toHaveLength(1);
    expect(gateway.arrangement(0)[0]?.notes).toHaveLength(4 + 6);
  });
});

describe('arranging and reading', () => {
  it('lays out scenes as back to back sections, repeating shorter clips', async () => {
    const { gateway, ok, sessionClip } = setup();
    await sessionClip(0, 0, 1); // drums intro: 1 bar
    await sessionClip(1, 0, 4); // keys intro: 4 bars
    await sessionClip(0, 1, 2); // drums drop: 2 bars
    const result = await ok('arrange_scenes', {
      sections: [{ scene_index: 0 }, { scene_index: 1, bars: 8 }],
      start_bar: 5,
    });
    expect(result).toMatchObject({
      sections: [
        { scene_index: 0, scene: 'Scene 1', from_bar: 5, to_bar: 9, tracks: 2 },
        { scene_index: 1, scene: 'Scene 2', from_bar: 9, to_bar: 17, tracks: 1 },
      ],
      to_bar: 17,
      copies: 9,
      undo_steps: 9,
    });
    expect(startTimes(gateway, 0)).toEqual([16, 20, 24, 28, 32, 40, 48, 56]);
    expect(startTimes(gateway, 1)).toEqual([16]);

    const arrangement = await ok('get_arrangement');
    expect(arrangement).toMatchObject({ view: 'session', position_bar: 1, end_bar: 17 });
    expect(arrangement.tracks).toEqual([
      {
        track_index: 0,
        name: 'Drums',
        clips: expect.arrayContaining([
          { arrangement_clip: 7, name: 'T0S1', from_bar: 15, to_bar: 17 },
        ]) as unknown,
      },
      {
        track_index: 1,
        name: 'Keys',
        clips: [{ arrangement_clip: 0, name: 'T1S0', from_bar: 5, to_bar: 9 }],
      },
    ]);
  });

  it('checks the whole plan before copying anything', async () => {
    const { gateway, ok, fail, sessionClip } = setup();
    await sessionClip(0, 0, 4);
    await sessionClip(1, 0, 4);
    await ok('create_midi_clip', { track_index: 1, start_bar: 3, bars: 1 });
    const overlap = await fail('arrange_scenes', { sections: [{ scene_index: 0 }] });
    expect(overlap).toContain('track 1 already has Arrangement clip 0');
    expect(overlap).toContain('nothing was changed');
    expect(gateway.arrangement(0)).toEqual([]);

    expect(await fail('arrange_scenes', { sections: [{ scene_index: 5 }] })).toContain(
      'scene 5 has no clips',
    );
    expect(await fail('arrange_scenes', { sections: [{ scene_index: 99 }] })).toContain(
      'scene 99 does not exist',
    );
    expect(
      await fail('arrange_scenes', { sections: [{ scene_index: 0, bars: 2 }], start_bar: 9 }),
    ).toContain('longer than the section');
    // Solo los tracks pedidos: el 0 no choca con nada.
    expect(
      await ok('arrange_scenes', { sections: [{ scene_index: 0 }], track_indexes: [0] }),
    ).toMatchObject({ copies: 1 });
  });

  it('copies an Arrangement clip earlier in the song, then deletes the original', async () => {
    const { gateway, ok } = setup();
    await ok('create_midi_clip', { track_index: 0, start_bar: 9, bars: 2, name: 'Hook' });
    expect(
      await ok('duplicate_clip_to_arrangement', {
        track_index: 0,
        arrangement_clip: 0,
        start_bar: 1,
        repeat: 2,
      }),
    ).toEqual({ track_index: 0, copies: 2, from_bar: 1, to_bar: 5, undo_steps: 2 });
    expect(startTimes(gateway, 0)).toEqual([0, 8, 32]);
    expect(gateway.arrangement(0).map((clip) => clip.name)).toEqual(['Hook', 'Hook', 'Hook']);
    expect(await ok('delete_arrangement_clip', { track_index: 0, arrangement_clip: 2 })).toEqual({
      deleted: 'Hook',
      from_bar: 9,
      to_bar: 11,
    });
    expect(startTimes(gateway, 0)).toEqual([0, 8]);
    await ok('undo');
    expect(startTimes(gateway, 0)).toEqual([0, 8, 32]);
  });
});

describe('Arrangement transport', () => {
  it('switches view, moves, loops and plays the Arrangement without undo steps', async () => {
    const { gateway, ok, fail } = setup();
    expect(await ok('transport', { action: 'show_arrangement' })).toEqual({
      view: 'arrangement',
    });
    expect(await ok('transport', { action: 'go_to_bar', bar: 9 })).toEqual({ position_bar: 9 });
    expect(await ok('transport', { action: 'loop_bars', bar: 17, bars: 8 })).toEqual({
      loop: { from_bar: 17, bars: 8 },
    });
    expect(gateway.loop).toEqual({ enabled: true, start: 64, length: 32 });
    expect(await ok('transport', { action: 'loop_off' })).toEqual({ loop: false });
    expect(await ok('transport', { action: 'play_arrangement', bar: 17 })).toEqual({
      playing: true,
      from_bar: 17,
    });
    expect(gateway.currentTime).toBe(64);
    expect(await fail('transport', { action: 'go_to_bar' })).toContain('go_to_bar needs bar');
    expect(await ok('undo')).toEqual({ undone: false });
  });
});

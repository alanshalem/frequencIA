import { describe, expect, it } from 'vitest';

import { planQuickLoop } from '../domain/samples/quick-loop.js';
import { runQuickLoop } from '../domain/samples/run-quick-loop.js';
import {
  FAKE_AUDIO_FILES,
  FakeAbletonGateway,
  type FakeTrackInit,
} from '../testing/fake-gateway.js';
import { InMemorySampleRepository } from '../testing/memory-samples.js';
import { createProducerRegistry } from './index.js';
import type { ToolContext, ToolOutcome } from './tool.js';

const registry = createProducerRegistry();

function library(): InMemorySampleRepository {
  const samples = new InMemorySampleRepository();
  samples.add('Loops/Drums/Full/Deep House 124 bpm.wav', 7.7);
  samples.add('Loops/Bass/Sub Bass Am 124 bpm.wav', 7.7);
  samples.add('Loops/Tonal/Keys/Rhodes Chords Fm 90 bpm.wav', 10.6);
  samples.add('One Shots/Drums/Kick/Kick 808.wav', 0.6);
  samples.add('One Shots/Drums/Snare/Snare Tight.wav', 0.3);
  samples.add('One Shots/Drums/Hihat/Hat Closed.wav', 0.1);
  // El fake de Live solo "encuentra" archivos que conoce.
  FAKE_AUDIO_FILES.push(...samples.all().map((sample) => sample.path));
  return samples;
}

function setup(tracks: FakeTrackInit[] = [], samples: InMemorySampleRepository | null = library()) {
  const gateway = new FakeAbletonGateway({ tracks });
  const ctx: ToolContext = { gateway, newSeed: () => 7, ...(samples === null ? {} : { samples }) };
  const run = async (name: string, input: unknown): Promise<ToolOutcome> => {
    const tool = registry.get(name);
    if (tool === undefined) throw new Error(`no tool ${name}`);
    return tool.execute(ctx, input);
  };
  const ok = async (name: string, input: unknown): Promise<Record<string, unknown>> => {
    const outcome = await run(name, input);
    if (!outcome.ok) throw new Error(`${name}: ${outcome.error.message}`);
    return outcome.output as Record<string, unknown>;
  };
  const fail = async (name: string, input: unknown): Promise<string> => {
    const outcome = await run(name, input);
    if (outcome.ok) throw new Error(`${name} should fail`);
    return outcome.error.message;
  };
  return { gateway, ok, fail };
}

describe('search_samples', () => {
  it('finds loops by tempo and key, and one-shots by drum voice', async () => {
    const { ok } = setup();
    expect(await ok('search_samples', { kind: 'loop', bpm: 125, key: 'am' })).toEqual({
      count: 1,
      samples: [
        {
          id: 2,
          name: 'Sub Bass Am 124 bpm',
          kind: 'loop',
          category: 'bass',
          bpm: 124,
          key: 'Am',
          seconds: 7.7,
          folder: 'loops/bass',
        },
      ],
    });
    const kicks = await ok('search_samples', { drum: 'kick' });
    expect(kicks.samples).toEqual([expect.objectContaining({ id: 4, drum: 'kick' })]);
    expect((await ok('search_samples', { text: 'deep house' })).count).toBe(1);
  });

  it('explains when there is no library or it is empty', async () => {
    expect(await setup([], null).fail('search_samples', {})).toContain('Library screen');
    expect(await setup([], new InMemorySampleRepository()).fail('search_samples', {})).toContain(
      'is empty',
    );
  });
});

describe('load_sample and create_audio_clip with sample ids', () => {
  it('loads a one-shot into Simpler in one-shot mode', async () => {
    const { gateway, ok } = setup([{ name: 'Kick' }]);
    expect(await ok('load_sample', { track_index: 0, sample_id: 4 })).toEqual({
      track_index: 0,
      device_index: 0,
      sample: 'Kick 808.wav',
      play_with: 'C3 (60)',
      undo_steps: 2,
    });
    expect(gateway.loadedSamples).toEqual([
      { trackIndex: 0, sample: 'Kick 808.wav', oneShot: true },
    ]);
    expect(gateway.devices(0)).toEqual([{ name: 'Simpler', className: 'OriginalSimpler' }]);
  });

  it('puts a library loop on an audio track', async () => {
    const { gateway, ok, fail } = setup([{ name: 'Loops', type: 'audio' }]);
    await ok('create_audio_clip', { track_index: 0, sample_id: 1, scene_index: 0 });
    expect(gateway.clip(0, 0)?.name).toBe('Deep House 124 bpm');
    expect(
      await fail('create_audio_clip', { track_index: 0, sample_id: 99, scene_index: 1 }),
    ).toContain('no sample with id 99');
    expect(
      await fail('create_audio_clip', {
        track_index: 0,
        sample_id: 1,
        file_path: '/x.wav',
        scene_index: 1,
      }),
    ).toContain('exactly one of sample_id or file_path');
  });
});

describe('runQuickLoop', () => {
  it('builds the planned tracks in Live and reports how many undo steps it took', async () => {
    const samples = library();
    const gateway = new FakeAbletonGateway({ tracks: [{ name: 'Existing' }] });
    const plan = planQuickLoop(samples.all(), {
      tempo: 124,
      bars: 2,
      categories: ['drums', 'bass'],
      seed: 5,
      drums: 'kit',
    });
    const result = await runQuickLoop(gateway, plan);
    expect(result.tracks.map((track) => track.name)).toEqual([
      'QL Kick',
      'QL Snare',
      'QL Hihat',
      'QL Bass',
    ]);
    expect(gateway.trackNames).toEqual(['Existing', 'QL Kick', 'QL Snare', 'QL Hihat', 'QL Bass']);
    expect(gateway.trackColor(4)).toBe('#FF8F1F');
    expect(gateway.clip(1, 0)?.length).toBe(8);
    expect(gateway.clip(1, 0)?.notes.every((note) => note.pitch === 60)).toBe(true);
    expect(gateway.clip(4, 0)?.name).toBe('Sub Bass Am 124 bpm');
    // Tempo 120 → 124 (1) + 3 one-shots × 5 pasos (la carga del sample son 2) + 1 loop × 3.
    expect(gateway.tempo).toBe(124);
    expect(result.undoSteps).toBe(19);
    for (let i = 0; i < result.undoSteps; i += 1) await gateway.undo();
    expect(gateway.trackNames).toEqual(['Existing']);
  });

  it('sets the tempo when the plan asks for another one', async () => {
    const gateway = new FakeAbletonGateway();
    const plan = planQuickLoop(library().all(), {
      tempo: 90,
      bars: 1,
      categories: ['melodic'],
      seed: 1,
    });
    const result = await runQuickLoop(gateway, plan);
    expect(gateway.tempo).toBe(90);
    expect(result.undoSteps).toBe(4);
  });
});

describe('build_drum_rack', () => {
  it('maps the samples to General MIDI pads so write_drum_pattern plays the kit', async () => {
    const { gateway, ok } = setup([{ name: 'Drums' }]);
    const result = await ok('build_drum_rack', {
      track_index: 0,
      pads: [{ sample_id: 6 }, { sample_id: 4 }, { sample_id: 5, pad: 'E1' }],
    });
    expect(result).toEqual({
      track_index: 0,
      device_index: 0,
      pads: [
        { pad: 'F#1', name: 'Hihat', sample: 'Hat Closed.wav' },
        { pad: 'C1', name: 'Kick', sample: 'Kick 808.wav' },
        { pad: 'E1', name: 'Snare', sample: 'Snare Tight.wav' },
      ],
      undo_steps: 2,
    });
    expect(gateway.devices(0)).toEqual([{ name: 'Drum Rack', className: 'DrumGroupDevice' }]);
    for (let i = 0; i < 2; i += 1) await gateway.undo();
    expect(gateway.devices(0)).toEqual([]);
  });

  it('picks one sample per voice, reproducibly by seed', async () => {
    const { gateway, ok } = setup([{ name: 'Drums' }]);
    const result = await ok('build_drum_rack', {
      track_index: 0,
      voices: ['kick', 'snare', 'hihat'],
      seed: 3,
    });
    expect(result.pads).toEqual([
      { pad: 'C1', name: 'Kick', sample: 'Kick 808.wav' },
      { pad: 'D1', name: 'Snare', sample: 'Snare Tight.wav' },
      { pad: 'F#1', name: 'Hihat', sample: 'Hat Closed.wav' },
    ]);
    expect(result.seed).toBe(3);
    expect(gateway.drumRacks).toHaveLength(1);
  });

  it('creates the track when there is none', async () => {
    const { gateway, ok } = setup([{ name: 'Keys' }]);
    const result = await ok('build_drum_rack', { voices: ['kick', 'hihat'], track_name: 'Kit' });
    expect(result).toMatchObject({ track_index: 1, created_track: 'Kit', undo_steps: 3 });
    expect(gateway.trackNames).toEqual(['Keys', 'Kit']);
    expect(gateway.devices(1)).toEqual([{ name: 'Drum Rack', className: 'DrumGroupDevice' }]);
  });

  it('does not create a track when the samples are missing', async () => {
    const { gateway, fail } = setup([]);
    expect(await fail('build_drum_rack', { voices: ['clap'] })).toContain('no clap one-shots');
    expect(gateway.trackNames).toEqual([]);
  });

  it('needs voices or pads, and samples for every voice', async () => {
    const { fail } = setup([{ name: 'Drums' }]);
    expect(await fail('build_drum_rack', { track_index: 0 })).toContain('voices');
    expect(await fail('build_drum_rack', { track_index: 0, voices: ['clap'] })).toContain(
      'no clap one-shots',
    );
  });

  it('explains missing samples, repeated pads and older Live versions', async () => {
    const { gateway, fail } = setup([{ name: 'Drums' }]);
    expect(await fail('build_drum_rack', { track_index: 0, pads: [{ sample_id: 99 }] })).toContain(
      'no sample with id 99',
    );
    expect(
      await fail('build_drum_rack', {
        track_index: 0,
        pads: [
          { sample_id: 4, pad: 'C1' },
          { sample_id: 5, pad: 36 },
        ],
      }),
    ).toContain('same note');
    gateway.drumRackChains = false;
    expect(await fail('build_drum_rack', { track_index: 0, pads: [{ sample_id: 4 }] })).toContain(
      'Live 12.3',
    );
  });
});

describe('runQuickLoop with a Drum Rack', () => {
  it('puts the one-shot kit on one track, each voice on its pad, in a single clip', async () => {
    const samples = library();
    const gateway = new FakeAbletonGateway({ tempo: 124 });
    const plan = planQuickLoop(samples.all(), {
      tempo: 124,
      bars: 1,
      categories: ['drums', 'bass'],
      seed: 5,
      drums: 'kit',
    });
    const result = await runQuickLoop(gateway, plan, { drumRack: true });
    expect(result.drumRack).toBe(true);
    expect(gateway.trackNames).toEqual(['QL Drums', 'QL Bass']);
    expect(gateway.drumRacks[0]?.pads.map((pad) => [pad.note, pad.name])).toEqual([
      [36, 'Kick'],
      [38, 'Snare'],
      [42, 'Hihat'],
    ]);
    const pitches = new Set(gateway.clip(0, 0)?.notes.map((note) => note.pitch));
    expect([...pitches].sort()).toEqual([36, 38, 42]);
    // Track + color + Drum Rack (2) + clip, y el bajo: track + color + clip.
    expect(result.undoSteps).toBe(8);
    for (let i = 0; i < result.undoSteps; i += 1) await gateway.undo();
    expect(gateway.trackNames).toEqual([]);
  });
});

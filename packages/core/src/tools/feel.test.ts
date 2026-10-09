import { describe, expect, it } from 'vitest';

import { FakeAbletonGateway } from '../testing/fake-gateway.js';
import { createProducerRegistry } from './index.js';
import type { ToolContext } from './tool.js';

const registry = createProducerRegistry();

function setup() {
  const gateway = new FakeAbletonGateway({
    tracks: [
      { name: 'Drums', devices: ['Drum Rack'] },
      { name: 'Bass', devices: ['Operator'] },
      { name: 'Keys', devices: ['Operator'] },
    ],
  });
  const ctx: ToolContext = { gateway, newSeed: () => 7 };
  const ok = async (name: string, input: unknown): Promise<Record<string, unknown>> => {
    const outcome = await registry.get(name)?.execute(ctx, input);
    if (outcome?.ok !== true) throw new Error(`${name}: ${JSON.stringify(outcome)}`);
    return outcome.output as Record<string, unknown>;
  };
  return { gateway, ok };
}

describe('groove and feel in the music tools', () => {
  it('drums use the style groove by default; straight + no variation is a plain loop', async () => {
    const { gateway, ok } = setup();
    await ok('write_drum_pattern', { track_index: 0, style: 'techno', bars: 4, humanize: 0 });
    await ok('write_drum_pattern', {
      track_index: 0,
      scene_index: 1,
      style: 'techno',
      bars: 4,
      humanize: 0,
      groove: 'straight',
      variation: 0,
    });
    const hats = (scene: number): number[] =>
      (gateway.clip(0, scene)?.notes ?? [])
        .filter((note) => note.pitch === 42)
        .map((note) => note.startTime);
    // techno_push: los hats van 6 ms atrás del grid.
    expect(hats(0).every((start) => Math.abs(start * 4 - Math.round(start * 4)) > 0.01)).toBe(true);
    expect(hats(1).every((start) => Number.isInteger(start * 4))).toBe(true);
  });

  it('chords strum and the top voice sings', async () => {
    const { gateway, ok } = setup();
    await ok('write_chord_progression', {
      track_index: 2,
      key: 'A',
      progression: ['i'],
      bars: 1,
      voicing: 'close',
      strum: 30,
    });
    const notes = [...(gateway.clip(2, 0)?.notes ?? [])].sort((a, b) => a.pitch - b.pitch);
    const [low, , top] = notes;
    // 30 ms a 120 BPM = 0.06 beats por voz.
    expect((top?.startTime ?? 0) - (low?.startTime ?? 0)).toBeGreaterThan(0.1);
    expect(top?.velocity ?? 0).toBeGreaterThan(notes[1]?.velocity ?? 0);
  });

  it('bass notes get gated lengths and accents instead of one fixed length', async () => {
    const { gateway, ok } = setup();
    await ok('write_bassline', {
      track_index: 1,
      key: 'F',
      progression: ['i'],
      pattern: 'bounce',
      bars: 4,
    });
    const notes = gateway.clip(1, 0)?.notes ?? [];
    expect(new Set(notes.map((note) => note.duration.toFixed(2))).size).toBeGreaterThan(1);
    expect(new Set(notes.map((note) => note.velocity)).size).toBeGreaterThan(2);
  });

  it('transform_clip applies a groove to an existing clip', async () => {
    const { gateway, ok } = setup();
    await gateway.createMidiClip({
      trackIndex: 2,
      sceneIndex: 0,
      length: 4,
      notes: [0, 0.25, 0.5, 0.75].map((startTime) => ({
        pitch: 60,
        startTime,
        duration: 0.2,
        velocity: 100,
        mute: false,
      })),
    });
    expect(await ok('transform_clip', { track_index: 2, groove: 'mpc_56' })).toMatchObject({
      groove: 'mpc_56',
    });
    const starts = gateway.clip(2, 0)?.notes.map((note) => note.startTime) ?? [];
    expect(starts[1]).toBeCloseTo(0.28);
    expect(starts[3]).toBeCloseTo(0.78);
  });
});

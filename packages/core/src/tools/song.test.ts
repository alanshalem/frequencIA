import { describe, expect, it } from 'vitest';

import { FakeAbletonGateway, type FakeTrackInit } from '../testing/fake-gateway.js';
import { createProducerRegistry } from './index.js';
import type { ToolContext } from './tool.js';

const registry = createProducerRegistry();

function setup(tracks: FakeTrackInit[] = [], seed = 7) {
  const gateway = new FakeAbletonGateway({ tracks });
  const ctx: ToolContext = { gateway, newSeed: () => seed, sleep: () => Promise.resolve() };
  const run = async (input: unknown) => {
    const outcome = await registry.get('compose_song')?.execute(ctx, input);
    if (outcome === undefined) throw new Error('no tool compose_song');
    return outcome;
  };
  const ok = async (input: unknown): Promise<Record<string, unknown>> => {
    const outcome = await run(input);
    if (!outcome.ok) throw new Error(outcome.error.message);
    return outcome.output as Record<string, unknown>;
  };
  const fail = async (input: unknown): Promise<string> => {
    const outcome = await run(input);
    if (outcome.ok) throw new Error('compose_song should fail');
    return outcome.error.message;
  };
  return { gateway, ok, fail };
}

const base = {
  style: 'house',
  key: 'A',
  progression: ['i', 'VI', 'III', 'VII'],
  sections: [
    { kind: 'intro', bars: 4 },
    { kind: 'build', bars: 4 },
    { kind: 'drop', bars: 8 },
  ],
};

describe('compose_song', () => {
  it('creates named tracks with sounds and places the clips at the right bars', async () => {
    const { gateway, ok } = setup();
    const result = await ok({ ...base, start_bar: 3 });
    const tracks = result.tracks as { part: string; track_index: number; name: string }[];
    expect(tracks.map((t) => t.name)).toEqual(['Drums', 'Bass', 'Chords', 'Riser']);
    expect(result.seed).toBe(7);
    expect(result.sections).toEqual([
      { name: 'Intro', kind: 'intro', from_bar: 3, to_bar: 7 },
      { name: 'Build', kind: 'build', from_bar: 7, to_bar: 11 },
      { name: 'Drop', kind: 'drop', from_bar: 11, to_bar: 19 },
    ]);
    const info = await gateway.getSessionInfo();
    expect(info.tracks.map((t) => t.name)).toEqual(['Drums', 'Bass', 'Chords', 'Riser']);
    const bass = tracks.find((t) => t.part === 'bass')?.track_index ?? -1;
    const riser = tracks.find((t) => t.part === 'riser')?.track_index ?? -1;
    const drums = tracks.find((t) => t.part === 'drums')?.track_index ?? -1;
    expect(gateway.devices(bass)).toHaveLength(1);
    expect(gateway.devices(riser)).toHaveLength(1);
    expect(gateway.devices(drums)).toHaveLength(0);
    expect(result.hints).toEqual(expect.arrayContaining([expect.stringContaining('Drum Rack')]));
    // Drop: bars 11-19 = beats 40-72; bass only plays in the drop.
    expect(gateway.arrangement(bass).map((c) => [c.startTime, c.endTime])).toEqual([[40, 72]]);
    expect(gateway.arrangement(riser).map((c) => [c.startTime, c.endTime])).toEqual([[24, 40]]);
    expect(gateway.arrangement(drums).map((c) => c.startTime)).toEqual([8, 24, 40]);
    const total = [bass, riser, drums, tracks[2]?.track_index ?? -1].reduce(
      (sum, i) => sum + gateway.arrangement(i).length,
      0,
    );
    expect(result.clips).toBe(total);
    expect(result.undo_steps).toBeGreaterThan(total);
    expect(result.hints).toEqual(
      expect.arrayContaining([expect.stringContaining('play_arrangement')]),
    );
  });

  it('is reproducible by seed and returns the seed it used', async () => {
    const a = setup([], 11);
    const b = setup([], 99);
    await a.ok(base);
    const second = await b.ok({ ...base, seed: 11 });
    expect(second.seed).toBe(11);
    const notes = (g: FakeAbletonGateway) => [1, 2, 3].map((i) => g.arrangement(i)[0]?.notes);
    expect(notes(b.gateway)).toEqual(notes(a.gateway));
    const c = setup([], 12);
    await c.ok(base);
    expect(c.gateway.arrangement(1).length).toBe(a.gateway.arrangement(1).length);
    expect(JSON.stringify(c.gateway.arrangement(0))).not.toBe(
      JSON.stringify(a.gateway.arrangement(0)),
    );
  });

  it('sets the tempo first when given, otherwise keeps the Set tempo', async () => {
    const withTempo = setup();
    await withTempo.ok({ ...base, tempo: 126 });
    expect(withTempo.gateway.tempo).toBe(126);
    expect(withTempo.gateway.calls.indexOf('setTempo')).toBeLessThan(
      withTempo.gateway.calls.indexOf('createMidiTrack'),
    );
    const without = setup();
    await without.ok(base);
    expect(without.gateway.tempo).toBe(120);
    expect(without.gateway.calls).not.toContain('setTempo');
  });

  it('skips sounds when sounds is false', async () => {
    const { gateway, ok } = setup();
    await ok({ ...base, sounds: false });
    expect(gateway.devices(1)).toHaveLength(0);
    expect(gateway.calls).not.toContain('insertDevice');
  });

  it('rejects a bad structure or chord without touching the set', async () => {
    const { gateway, fail } = setup();
    expect(await fail({ ...base, progression: ['Xyz9'] })).toBeTruthy();
    expect(
      await fail({
        ...base,
        sections: Array.from({ length: 9 }, () => ({ kind: 'drop', bars: 64 })),
      }),
    ).toContain('at most');
    expect(await fail({ ...base, sections: [] })).toBeTruthy();
    expect(gateway.calls.filter((c) => c !== 'getSessionInfo')).toEqual([]);
    expect((await gateway.getSessionInfo()).tracks).toHaveLength(0);
  });

  it('reports how many undo steps were made when Live fails midway', async () => {
    const { gateway, fail } = setup();
    gateway.failNext('createArrangementClip', 'LIVE_ERROR', 'boom');
    const message = await fail(base);
    expect(message).toContain('boom');
    expect(message).toMatch(/undo steps/);
  });
});

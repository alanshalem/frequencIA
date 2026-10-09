import { describe, expect, it } from 'vitest';

import { FakeAbletonGateway, type FakeTrackInit } from '../testing/fake-gateway.js';
import { createProducerRegistry } from './index.js';
import type { ToolContext } from './tool.js';

const registry = createProducerRegistry();

function setup(tracks: FakeTrackInit[]) {
  const gateway = new FakeAbletonGateway({ tracks });
  const ctx: ToolContext = { gateway, newSeed: () => 7, sleep: () => Promise.resolve() };
  const run = async (name: string, input: unknown) => {
    const outcome = await registry.get(name)?.execute(ctx, input);
    if (outcome === undefined) throw new Error(`no tool ${name}`);
    return outcome;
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

describe('design_sound', () => {
  it('loads the recipe synth on an empty track (Live: insert + parameters = 2 undo steps)', async () => {
    const { gateway, ok } = setup([{ name: 'Bass' }]);
    const result = await ok('design_sound', { track_index: 0, recipe: 'growl_bass' });
    expect(result).toMatchObject({ recipe: 'growl_bass', instrument: 'Wavetable', undo_steps: 2 });
    expect(result).not.toHaveProperty('skipped');
    expect(result.parameters_set).toBe(15);
    const detail = await gateway.getDeviceParameters(0, 0);
    const shown = Object.fromEntries(detail.parameters.map((p) => [p.name, p.display]));
    expect(shown['Flt 1 Slope']).toBe('24');
    expect(shown['Sub On']).toBe('On');
    await gateway.undo();
    expect(gateway.devices(0)).toHaveLength(1);
    await gateway.undo();
    expect(gateway.devices(0)).toEqual([]);
  });

  it('reshapes the same synth, and refuses to replace another instrument', async () => {
    const { gateway, ok, fail } = setup([
      { name: 'Lead', devices: ['Wavetable'] },
      { name: 'Keys', devices: ['Drum Rack'] },
    ]);
    await ok('design_sound', { track_index: 0, recipe: 'trance_lead' });
    expect(gateway.devices(0)).toHaveLength(1);
    expect(await fail('design_sound', { track_index: 1, recipe: 'pluck' })).toContain(
      'already plays "Drum Rack"',
    );
  });
});

describe('add_effects', () => {
  it('adds a tuned chain and ducks it with the kick', async () => {
    const { gateway, ok } = setup([{ name: 'Kick' }, { name: 'Bass', devices: ['Operator'] }]);
    const result = await ok('add_effects', { track_index: 1, chain: 'bass', sidechain_from: 0 });
    expect(result).toEqual({
      chain: 'bass',
      devices: ['EQ Eight', 'Saturator', 'Compressor'],
      sidechain_from: 'Kick',
      undo_steps: 8,
    });
    expect(gateway.sidechainSource(1, 3)).toBe(0);
    const eq = await gateway.getDeviceParameters(1, 1);
    expect(eq.parameters.find((p) => p.name === '1 Filter Type A')?.display).toBe('High Pass 48dB');
  });

  it('builds returns and a master chain, and explains what cannot be sidechained', async () => {
    const { gateway, ok, fail } = setup([{ name: 'Lead' }]);
    await ok('create_track', { type: 'return', name: 'Reverb' });
    expect(await ok('add_effects', { return_index: 0, chain: 'reverb_return' })).toMatchObject({
      devices: ['EQ Eight', 'Hybrid Reverb'],
    });
    const reverb = await gateway.getDeviceParameters({ returnIndex: 0 }, 1);
    expect(reverb.parameters.find((p) => p.name === 'Dry/Wet')?.display).toBe('100.0 %');
    expect(await ok('add_effects', { master: true, chain: 'master' })).toMatchObject({
      devices: ['EQ Eight', 'Glue Compressor', 'Limiter'],
    });
    expect(
      await fail('add_effects', { track_index: 0, chain: 'lead', sidechain_from: 0 }),
    ).toContain('the lead chain has no compressor');
    expect(await fail('add_effects', { chain: 'lead' })).toContain('exactly one of');
  });
});

describe('balance_mix', () => {
  it('plays, measures and moves each fader towards its role target, then stops', async () => {
    const { gateway, ok } = setup([{ name: 'Kick' }, { name: 'Bass' }, { name: 'Pad' }]);
    // Medidores a fader 0 dB: kick -2 dBFS, bass -2 dBFS, pad en silencio.
    gateway.meterLevels = { 0: 10 ** (-2 / 20), 1: 10 ** (-2 / 20) };
    const result = await ok('balance_mix', { seconds: 2 });
    expect(result.changed).toEqual([
      { track: 'Kick', role: 'drums', peak_db: -2, from: '0 dB', to: '-4.0 dB' },
      { track: 'Bass', role: 'bass', peak_db: -2, from: '0 dB', to: '-6.0 dB' },
    ]);
    expect(result.silent).toEqual(['Pad']);
    expect(gateway.isPlaying).toBe(false);
  });

  it('measures from a bar of the Arrangement and puts the position back', async () => {
    const { gateway, ok } = setup([{ name: 'Kick' }]);
    gateway.meterLevels = { 0: 10 ** (-6 / 20) };
    gateway.currentTime = 8;
    const setArrangement = gateway.setArrangement.bind(gateway);
    const moves: number[] = [];
    gateway.setArrangement = async (changes) => {
      if (changes.time !== undefined) moves.push(changes.time);
      return setArrangement(changes);
    };
    await ok('balance_mix', { from_bar: 17 });
    expect(moves).toEqual([64, 8]);
    expect(gateway.currentTime).toBe(8);
  });
});

describe('add_transition', () => {
  it('drops the kick, adds a snare roll and a crash around a section start', async () => {
    const { gateway, ok, fail } = setup([{ name: 'Drums', devices: ['Drum Rack'] }]);
    await ok('write_drum_pattern', {
      track_index: 0,
      style: 'techno',
      bars: 8,
      start_bar: 1,
      fills: false,
      variation: 0,
      humanize: 0,
    });
    const kicksIn = (from: number, to: number): number =>
      (gateway.arrangement(0)[0]?.notes ?? []).filter(
        (n) => n.pitch === 36 && n.startTime >= from && n.startTime < to,
      ).length;
    expect(kicksIn(16, 20)).toBe(4);
    expect(
      await ok('add_transition', { track_index: 0, at_bar: 6, kind: 'kick_out' }),
    ).toMatchObject({ notes_removed: 4, undo_steps: 1 });
    expect(kicksIn(16, 20)).toBe(0);
    expect(kicksIn(20, 24)).toBe(4);
    const roll = await ok('add_transition', { track_index: 0, at_bar: 6, kind: 'snare_roll' });
    // 12 semicorcheas y 8 fusas en el último beat.
    expect(roll.notes_added).toBe(20);
    await ok('add_transition', { track_index: 0, at_bar: 5, kind: 'crash' });
    expect(gateway.arrangement(0)[0]?.notes.some((n) => n.pitch === 49 && n.startTime === 16)).toBe(
      true,
    );
    expect(await fail('add_transition', { track_index: 0, at_bar: 40, kind: 'crash' })).toContain(
      'no Arrangement clip at bar 40',
    );
  });
});

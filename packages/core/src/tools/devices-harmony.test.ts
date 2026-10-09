import { describe, expect, it } from 'vitest';

import { midiToNoteName } from '../domain/music/notes.js';
import { FakeAbletonGateway, type FakeTrackInit } from '../testing/fake-gateway.js';
import { parameterMatches } from './definitions/devices.js';
import { createProducerRegistry } from './index.js';
import type { ToolContext, ToolOutcome } from './tool.js';

const registry = createProducerRegistry();

function setup(tracks: FakeTrackInit[] = [{ name: 'Keys' }]) {
  const gateway = new FakeAbletonGateway({ tracks });
  const ctx: ToolContext = { gateway, newSeed: () => 1 };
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
  return { gateway, ok, fail };
}

describe('rename_track and set_track_color', () => {
  it('renames and colors by name or hex', async () => {
    const { gateway, ok } = setup();
    await ok('rename_track', { track_index: 0, name: 'Bass' });
    await ok('set_track_color', { track_index: 0, color: 'orange' });
    expect(gateway.trackNames).toEqual(['Bass']);
    expect(gateway.trackColor(0)).toBe('#FF8F1F');
    await ok('set_track_color', { track_index: 0, color: '#10a4ee' });
    expect(gateway.trackColor(0)).toBe('#10A4EE');
  });

  it('rejects unknown color names', async () => {
    const { fail } = setup();
    expect((await fail('set_track_color', { track_index: 0, color: 'beige' })).code).toBe(
      'INVALID_INPUT',
    );
  });
});

describe('load_instrument', () => {
  it('inserts native synths by name, case-insensitively, as one undo step', async () => {
    const { gateway, ok } = setup();
    const result = await ok('load_instrument', { track_index: 0, name: 'operator' });
    expect(result).toEqual({
      track_index: 0,
      loaded: 'Operator',
      devices: [{ index: 0, name: 'Operator' }],
    });
    await ok('undo', {});
    expect(gateway.devices(0)).toEqual([]);
  });

  it('loads a drum kit from the browser when the name matches one item', async () => {
    const { gateway, ok } = setup([{ name: 'Drums' }]);
    const result = await ok('load_instrument', { track_index: 0, name: '909 Core Kit' });
    expect(result.loaded).toBe('909 Core Kit');
    expect(gateway.devices(0)).toEqual([{ name: '909 Core Kit', className: 'DrumGroupDevice' }]);
  });

  it('returns candidates instead of guessing when several items match', async () => {
    const { gateway, ok } = setup([{ name: 'Drums' }]);
    const result = await ok('load_instrument', { track_index: 0, name: 'core kit' });
    expect(result.loaded).toBe(false);
    expect((result.candidates as { name: string }[]).map((c) => c.name)).toEqual([
      '909 Core Kit',
      '808 Core Kit',
    ]);
    expect(gateway.devices(0)).toEqual([]);
  });

  it('then loads the chosen candidate by uri', async () => {
    const { gateway, ok } = setup([{ name: 'Drums' }]);
    await ok('load_browser_item', { track_index: 0, uri: 'query:808' });
    expect(gateway.devices(0)[0]?.name).toBe('808 Core Kit');
  });

  it('explains when nothing matches', async () => {
    const { fail } = setup();
    const error = await fail('load_instrument', { track_index: 0, name: 'Minimoog' });
    expect(error.message).toContain('nothing in the Live browser matches "Minimoog"');
  });

  it('falls back to the browser when Live cannot insert devices by name (Live 11)', async () => {
    const { gateway, ok } = setup();
    gateway.failNext('insertDevice', 'UNSUPPORTED', 'needs Live 12');
    const result = await ok('load_instrument', { track_index: 0, name: 'Operator' });
    expect(result.loaded).toBe('Operator');
    expect(gateway.calls).toContain('loadBrowserItem');
  });
});

describe('load_audio_effect', () => {
  it('inserts native effects at the end of the chain', async () => {
    const { gateway, ok } = setup([{ name: 'Bass', devices: ['Operator'] }]);
    const result = await ok('load_audio_effect', { track_index: 0, name: 'compressor' });
    expect(result.devices).toEqual([
      { index: 0, name: 'Operator' },
      { index: 1, name: 'Compressor' },
    ]);
    expect(gateway.devices(0).map((d) => d.name)).toEqual(['Operator', 'Compressor']);
  });
});

describe('parameters', () => {
  it('lists parameters as Live shows them, with a filter', async () => {
    const { ok } = setup([{ name: 'Bass', devices: ['Operator'] }]);
    const all = await ok('get_device_parameters', { track_index: 0, device_index: 0 });
    expect(all.device).toBe('Operator');
    const filtered = await ok('get_device_parameters', {
      track_index: 0,
      device_index: 0,
      filter: 'filter',
    });
    expect(filtered.parameters).toEqual([{ index: 1, name: 'Filter Freq', value: '20.00 kHz' }]);
  });

  it('sets a parameter by name with a display value', async () => {
    const { ok } = setup([{ name: 'Bass', devices: ['Operator'] }]);
    const result = await ok('set_device_parameter', {
      track_index: 0,
      device_index: 0,
      parameter: 'filter freq',
      value: '800 Hz',
    });
    expect(result).toEqual({
      device: 'Operator',
      parameter: 'Filter Freq',
      from: '20.00 kHz',
      to: '800.0 Hz',
    });
  });

  it('sets options by name and parameters by index or partial name', async () => {
    const { ok } = setup([{ name: 'Bass', devices: ['Operator'] }]);
    const wave = await ok('set_device_parameter', {
      track_index: 0,
      device_index: 0,
      parameter: 'wave',
      value: 'Square',
    });
    expect(wave.to).toBe('Square');
    const volume = await ok('set_device_parameter', {
      track_index: 0,
      device_index: 0,
      parameter: 3,
      value: -6,
    });
    expect(volume.to).toBe('-6.0 dB');
  });

  it('explains unknown or ambiguous parameter names', async () => {
    const { fail } = setup([{ name: 'Bass', devices: ['Operator'] }]);
    const unknown = await fail('set_device_parameter', {
      track_index: 0,
      device_index: 0,
      parameter: 'resonance',
      value: '1',
    });
    expect(unknown.message).toContain('call get_device_parameters');
    const ambiguous = await fail('set_device_parameter', {
      track_index: 0,
      device_index: 0,
      parameter: 'o',
      value: '1',
    });
    expect(ambiguous.message).toContain('matches several parameters');
  });

  it('turns devices on and off', async () => {
    const { ok } = setup([{ name: 'Bass', devices: ['Operator'] }]);
    expect(await ok('set_device_on', { track_index: 0, device_index: 0, on: false })).toEqual({
      device_index: 0,
      on: false,
    });
  });
});

describe('write_chord_progression', () => {
  it('writes the voiced progression as one clip and reports the chords', async () => {
    const { gateway, ok } = setup();
    const result = await ok('write_chord_progression', {
      track_index: 0,
      key: 'A',
      scale: 'minor',
      progression: ['i', 'VI', 'VII', 'v'],
      bars: 16,
      bars_per_chord: 4,
      rhythm: 'stabs',
    });
    expect(result.chords).toEqual(['Am', 'F', 'G', 'Em']);
    const clip = gateway.clip(0, 0);
    expect(clip?.length).toBe(64);
    expect(clip?.name).toBe('Am F G Em');
    expect(result.notes_added).toBe(clip?.notes.length);
    expect(result.hints).toEqual([expect.stringContaining('load_instrument')]);
  });

  it('accepts chord names and reports bad chords as fixable input errors', async () => {
    const { ok, fail } = setup();
    expect(
      (
        await ok('write_chord_progression', {
          track_index: 0,
          key: 'C',
          progression: ['Am', 'F', 'C', 'G'],
        })
      ).chords,
    ).toEqual(['Am', 'F', 'C', 'G']);
    const error = await fail('write_chord_progression', {
      track_index: 0,
      scene_index: 1,
      key: 'C',
      progression: ['Xm'],
    });
    expect(error).toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('Invalid chord "Xm"') as string,
    });
  });
});

describe('write_bassline', () => {
  it('writes a bassline from a progression in the bass register', async () => {
    const { gateway, ok } = setup([{ name: 'Bass' }]);
    await ok('write_bassline', {
      track_index: 0,
      key: 'A',
      progression: ['i', 'VI'],
      pattern: 'root',
      bars: 2,
    });
    expect(gateway.clip(0, 0)?.notes.map((note) => midiToNoteName(note.pitch))).toEqual([
      'A1',
      'F1',
    ]);
  });

  it('follows the chords of another clip, bar by bar', async () => {
    const { gateway, ok } = setup([{ name: 'Keys' }, { name: 'Bass' }]);
    await ok('write_chord_progression', {
      track_index: 0,
      key: 'A',
      progression: ['Am', 'F', 'G', 'Em'],
    });
    const result = await ok('write_bassline', {
      track_index: 1,
      key: 'A',
      follow_chords_from: { track_index: 0, scene_index: 0 },
      pattern: 'root',
      bars: 4,
    });
    expect(result.chords).toEqual(['Am', 'F', 'G', 'Em']);
    expect(gateway.clip(1, 0)?.notes.map((note) => midiToNoteName(note.pitch))).toEqual([
      'A1',
      'F1',
      'G1',
      'E1',
    ]);
  });

  it('needs exactly one source of chords', async () => {
    const { fail } = setup();
    expect((await fail('write_bassline', { track_index: 0, key: 'A' })).message).toContain(
      'exactly one',
    );
  });
});

describe('parameter names', () => {
  it('match Live abbreviations with whole words', () => {
    expect(parameterMatches('Flt 1 Freq', 'filter')).toBe(true);
    expect(parameterMatches('Flt 1 Freq', 'filter frequency')).toBe(true);
    expect(parameterMatches('LP Freq', 'cutoff')).toBe(true);
    expect(parameterMatches('Filter Freq', 'cutoff')).toBe(true);
    expect(parameterMatches('AEG1 Rel', 'release')).toBe(true);
    expect(parameterMatches('Amp Attack', 'attack')).toBe(true);
    expect(parameterMatches('Osc 1 Pos', 'filter')).toBe(false);
    expect(parameterMatches('Dry/Wet', 'dry/wet')).toBe(true);
  });
});

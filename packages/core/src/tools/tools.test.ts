import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { DRUM_VOICES } from '../domain/music/drums.js';
import { FakeAbletonGateway, type FakeTrackInit } from '../testing/fake-gateway.js';
import {
  COMPACT_EXCLUDED,
  createProducerRegistry,
  PRODUCER_TOOLS,
  SAMPLE_TOOLS,
  toolInputJsonSchema,
  ToolRegistry,
} from './index.js';
import { defineTool, type ToolContext, type ToolOutcome } from './tool.js';

const registry = createProducerRegistry();

function setup(tracks: FakeTrackInit[] = []): { gateway: FakeAbletonGateway; ctx: ToolContext } {
  const gateway = new FakeAbletonGateway({ tracks });
  return { gateway, ctx: { gateway, newSeed: () => 1234 } };
}

async function run(ctx: ToolContext, name: string, input: unknown): Promise<ToolOutcome> {
  const tool = registry.get(name);
  if (tool === undefined) throw new Error(`no tool ${name}`);
  return tool.execute(ctx, input);
}

async function ok(
  ctx: ToolContext,
  name: string,
  input: unknown = {},
): Promise<Record<string, unknown>> {
  const outcome = await run(ctx, name, input);
  if (!outcome.ok) throw new Error(`${name} failed: ${outcome.error.message}`);
  return outcome.output as Record<string, unknown>;
}

async function fail(
  ctx: ToolContext,
  name: string,
  input: unknown,
): Promise<{ code: string; message: string }> {
  const outcome = await run(ctx, name, input);
  if (outcome.ok) throw new Error(`${name} should have failed`);
  return outcome.error;
}

describe('producer tool registry', () => {
  it('has unique snake_case names, descriptions and JSON-Schema-convertible inputs', () => {
    const names = PRODUCER_TOOLS.map((tool) => tool.name);
    expect(new Set(names).size).toBe(names.length);
    for (const tool of PRODUCER_TOOLS) {
      expect(tool.name).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(tool.description.length).toBeGreaterThan(10);
      const schema = z.toJSONSchema(tool.inputSchema, { io: 'input' });
      expect(schema.type).toBe('object');
    }
  });

  it('rejects duplicate names and non snake_case names', () => {
    const [tool] = PRODUCER_TOOLS;
    expect(() => new ToolRegistry(tool ? [tool, tool] : [])).toThrow(/duplicate/);
    expect(() =>
      defineTool({
        name: 'BadName',
        description: 'x',
        inputSchema: z.object({}),
        destructive: false,
        mutates: false,
        handler: () => Promise.resolve(null),
      }),
    ).toThrow(/snake_case/);
  });
});

describe('tool execution', () => {
  it('returns a structured INVALID_INPUT error with the failing path, without calling Live', async () => {
    const { gateway, ctx } = setup([{ name: 'Keys' }]);
    const error = await fail(ctx, 'add_notes', {
      track_index: 0,
      notes: [{ pitch: 200, start: 0, duration: 1 }],
    });
    expect(error.code).toBe('INVALID_INPUT');
    expect(error.message).toMatch(/^Invalid arguments for add_notes: notes\.0\.pitch/);
    expect(error.message).toMatch(/call add_notes again\.$/);
    expect(gateway.calls).toEqual([]);
  });

  it('treats a missing input as an empty object', async () => {
    const { ctx } = setup();
    await expect(ok(ctx, 'get_session_info', undefined)).resolves.toHaveProperty('tempo', 120);
  });

  it('passes gateway errors through with their code', async () => {
    const { gateway, ctx } = setup();
    gateway.failNext('setTempo', 'TIMEOUT', 'Live did not answer');
    await expect(fail(ctx, 'set_tempo', { bpm: 128 })).resolves.toEqual({
      code: 'TIMEOUT',
      message: 'Live did not answer',
    });
  });

  it('turns unexpected exceptions into INTERNAL', async () => {
    const tool = defineTool({
      name: 'explodes',
      description: 'always throws',
      inputSchema: z.object({}),
      destructive: false,
      mutates: false,
      handler: () => Promise.reject(new Error('boom')),
    });
    await expect(tool.execute(setup().ctx, {})).resolves.toEqual({
      ok: false,
      error: { code: 'INTERNAL', message: 'boom' },
    });
  });
});

describe('get_session_info', () => {
  it('returns a compact view without default flags', async () => {
    const { ctx } = setup([
      { name: 'Drums', devices: ['Drum Rack'] },
      { name: 'Vox', type: 'audio' },
    ]);
    const view = await ok(ctx, 'get_session_info');
    expect(view).toMatchObject({
      tempo: 120,
      time_signature: '4/4',
      scene_count: 8,
      tracks: [
        { index: 0, name: 'Drums', type: 'midi', devices: ['Drum Rack'] },
        { index: 1, name: 'Vox', type: 'audio', devices: [] },
      ],
    });
    expect(view).not.toHaveProperty('named_scenes');
    expect((view.tracks as object[])[0]).not.toHaveProperty('muted');
  });
});

describe('tracks, clips and notes', () => {
  it('creates a named MIDI track', async () => {
    const { gateway, ctx } = setup([{ name: 'Vox', type: 'audio' }]);
    await expect(ok(ctx, 'create_track', { name: 'Bass' })).resolves.toEqual({
      track_index: 1,
      name: 'Bass',
    });
    expect(gateway.trackNames).toEqual(['Vox', 'Bass']);
  });

  it('converts bars to beats using the set time signature', async () => {
    const { gateway, ctx } = setup([{ name: 'Keys' }]);
    gateway.timeSignature = { numerator: 6, denominator: 8 };
    const result = await ok(ctx, 'create_midi_clip', { track_index: 0, bars: 2 });
    expect(result).toEqual({ track_index: 0, scene_index: 0, bars: 2, length_beats: 6 });
  });

  it('adds notes given by name and reads them back with names', async () => {
    const { ctx } = setup([{ name: 'Bass' }]);
    await ok(ctx, 'create_midi_clip', { track_index: 0, bars: 1 });
    await ok(ctx, 'add_notes', {
      track_index: 0,
      notes: [
        { pitch: 'A1', start: 0, duration: 1 },
        { pitch: 45, start: 1, duration: 0.5, velocity: 90, mute: true },
      ],
    });
    const read = await ok(ctx, 'get_clip', { track_index: 0 });
    expect(read).toEqual({
      name: '',
      type: 'midi',
      length_beats: 4,
      looping: true,
      loop_start: 0,
      loop_end: 4,
      note_count: 2,
      notes: [
        { pitch: 45, name: 'A1', start: 0, duration: 1, velocity: 100 },
        { pitch: 45, name: 'A1', start: 1, duration: 0.5, velocity: 90, mute: true },
      ],
    });
  });

  it('reports an invalid note name as INVALID_INPUT', async () => {
    const { ctx } = setup([{ name: 'Bass' }]);
    const error = await fail(ctx, 'add_notes', {
      track_index: 0,
      notes: [{ pitch: 'H2', start: 0, duration: 1 }],
    });
    expect(error.code).toBe('INVALID_INPUT');
    expect(error.message).toContain('Invalid note name "H2"');
  });

  it('undo reverts the last change', async () => {
    const { gateway, ctx } = setup();
    await ok(ctx, 'set_tempo', { bpm: 90 });
    await expect(ok(ctx, 'undo')).resolves.toEqual({ undone: true });
    expect(gateway.tempo).toBe(120);
  });
});

describe('write_drum_pattern', () => {
  it('writes a whole groove as one clip and one undo step', async () => {
    const { gateway, ctx } = setup([{ name: 'Drums' }]);
    const result = await ok(ctx, 'write_drum_pattern', { track_index: 0, style: 'house' });

    expect(result).toMatchObject({
      track_index: 0,
      scene_index: 0,
      style: 'house',
      bars: 4,
      seed: 1234,
    });
    const clip = gateway.clip(0, 0);
    expect(clip?.length).toBe(16);
    expect(clip?.notes.filter((n) => n.pitch === DRUM_VOICES.kick)).toHaveLength(16);
    expect(result.notes_added).toBe(clip?.notes.length);

    await ok(ctx, 'undo');
    expect(gateway.clip(0, 0)).toBeUndefined();
  });

  it('is reproducible with the returned seed', async () => {
    const first = setup([{ name: 'Drums' }]);
    const second = setup([{ name: 'Drums' }]);
    await ok(first.ctx, 'write_drum_pattern', { track_index: 0, style: 'lofi', seed: 77 });
    await ok(second.ctx, 'write_drum_pattern', { track_index: 0, style: 'lofi', seed: 77 });
    expect(first.gateway.clip(0, 0)?.notes).toEqual(second.gateway.clip(0, 0)?.notes);
  });

  it('hints about tempo and a missing instrument', async () => {
    const { ctx } = setup([{ name: 'Drums' }]);
    const result = await ok(ctx, 'write_drum_pattern', { track_index: 0, style: 'dnb', bars: 2 });
    expect(result.hints).toEqual([
      expect.stringContaining('170-176 BPM'),
      expect.stringContaining('no instrument'),
    ]);
  });

  it('refuses audio tracks and missing tracks with actionable messages', async () => {
    const { ctx } = setup([{ name: 'Vox', type: 'audio' }]);
    await expect(
      fail(ctx, 'write_drum_pattern', { track_index: 0, style: 'trap' }),
    ).resolves.toEqual({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('create a MIDI track first') as string,
    });
    const missing = await fail(ctx, 'write_drum_pattern', { track_index: 3, style: 'trap' });
    expect(missing.message).toContain('track 3 does not exist');
  });

  it('passes through Live refusing an occupied slot', async () => {
    const { ctx } = setup([{ name: 'Drums' }]);
    await ok(ctx, 'write_drum_pattern', { track_index: 0, style: 'techno' });
    const error = await fail(ctx, 'write_drum_pattern', { track_index: 0, style: 'techno' });
    expect(error).toEqual({ code: 'BAD_REQUEST', message: 'track 0, scene 0 already has a clip' });
  });

  it('rejects unknown styles listing the valid ones in the schema', async () => {
    const { ctx } = setup([{ name: 'Drums' }]);
    const error = await fail(ctx, 'write_drum_pattern', { track_index: 0, style: 'polka' });
    expect(error.code).toBe('INVALID_INPUT');
    expect(error.message).toContain('style');
  });
});

describe('toolInputJsonSchema', () => {
  it('drops what does not help the model choose arguments', () => {
    const schema = toolInputJsonSchema(
      z.object({
        track_index: z.int().min(0),
        name: z.string().min(1).max(200).optional(),
        start_bar: z.int().min(1).max(10000).optional(),
        length: z.number().gt(0),
        notes: z.array(z.int().min(0).max(127)).min(1).max(2000),
        semitones: z.int().min(-48).max(48),
      }),
    );
    // Los límites que orientan al modelo (0-127, ±48) se quedan; zod valida todo igual.
    expect(schema).toEqual({
      type: 'object',
      properties: {
        track_index: { type: 'integer' },
        name: { type: 'string' },
        start_bar: { type: 'integer' },
        length: { type: 'number' },
        notes: { type: 'array', items: { type: 'integer', maximum: 127 } },
        semitones: { type: 'integer', minimum: -48, maximum: 48 },
      },
      required: ['track_index', 'length', 'notes', 'semitones'],
    });
  });
});

describe('compact registry', () => {
  it('leaves out the least used tools for providers with small request limits', () => {
    const full = createProducerRegistry()
      .list()
      .map((tool) => tool.name);
    const compact = createProducerRegistry({ compact: true })
      .list()
      .map((tool) => tool.name);
    expect(full).toEqual(expect.arrayContaining([...COMPACT_EXCLUDED]));
    expect(compact.some((name) => COMPACT_EXCLUDED.has(name))).toBe(false);
    expect(compact).toEqual(expect.arrayContaining(['design_sound', 'add_effects', 'undo']));
  });

  it('drops the sample tools when there is no library', () => {
    const names = createProducerRegistry({ samples: false })
      .list()
      .map((tool) => tool.name);
    expect(names.some((name) => SAMPLE_TOOLS.has(name))).toBe(false);
    expect(names).toContain('create_audio_clip');
  });
});

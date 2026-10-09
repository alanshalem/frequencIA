import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

import { createProducerRegistry } from '@frequencia/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AbletonClient } from './client.js';
import { AbletonError } from './errors.js';
import { BridgeAbletonGateway } from './gateway.js';
import { type CheckResult, runLiveCheck } from './live-check.js';

const REMOTE_SCRIPT_DIR = resolve(import.meta.dirname, '../../../remote-script');
const PYTHON =
  process.platform === 'win32'
    ? join(REMOTE_SCRIPT_DIR, '.venv', 'Scripts', 'python.exe')
    : join(REMOTE_SCRIPT_DIR, '.venv', 'bin', 'python');
const TOKEN = 'interop-token-0123456789';

let fakeLive: ChildProcess;
let port: number;

/** Arranca dev/fake_live.py en un puerto libre y espera a que escuche. */
function startFakeLive(): Promise<number> {
  if (!existsSync(PYTHON)) {
    throw new Error(`${PYTHON} not found: run "uv sync" in remote-script/ first`);
  }
  fakeLive = spawn(PYTHON, ['-m', 'dev.fake_live', '--port', '0', '--token', TOKEN], {
    cwd: REMOTE_SCRIPT_DIR,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  return new Promise((resolvePort, reject) => {
    fakeLive.once('error', reject);
    fakeLive.once('exit', (code) => {
      reject(new Error(`fake Live exited with code ${String(code)}`));
    });
    createInterface({ input: fakeLive.stdout as NodeJS.ReadableStream }).on('line', (line) => {
      const match = /listening on 127\.0\.0\.1:(\d+)/.exec(line);
      if (match?.[1] !== undefined) resolvePort(Number(match[1]));
    });
  });
}

beforeAll(async () => {
  port = await startFakeLive();
});

afterAll(() => {
  fakeLive.kill();
});

async function rejection(promise: Promise<unknown>): Promise<AbletonError> {
  const reason = await promise.then(
    () => new Error('expected a rejection'),
    (error: unknown) => error,
  );
  if (!(reason instanceof AbletonError)) throw reason;
  return reason;
}

describe('TS client ↔ Python Remote Script (fake LOM)', () => {
  it('creates a MIDI track with a clip and notes', async () => {
    const client = new AbletonClient({ port, token: TOKEN });
    try {
      const hello = await client.connect();
      expect(hello.commands).toContain('add_notes');

      const { track_index } = await client.call('create_midi_track', { name: 'Bass' });
      await client.call('create_midi_clip', { track_index, scene_index: 0, length: 4 });
      const notes = [0, 1, 2, 3].map((beat) => ({ pitch: 45, start_time: beat, duration: 0.5 }));
      await expect(
        client.call('add_notes', { track_index, scene_index: 0, notes }),
      ).resolves.toEqual({ added: 4 });

      const info = await client.call('get_session_info', {});
      expect(info.tracks.map((track) => track.name)).toContain('Bass');
      expect(info.tracks[track_index]?.type).toBe('midi');
    } finally {
      client.close();
    }
  });

  it('returns BAD_REQUEST with the failing path for invalid params', async () => {
    const client = new AbletonClient({ port, token: TOKEN });
    try {
      const failure = await rejection(client.callRaw('set_tempo', { tempo: 5000 }));
      expect(failure.code).toBe('BAD_REQUEST');
      expect(failure.message).toBe('params.tempo: must be <= 999');
    } finally {
      client.close();
    }
  });

  it('rejects a wrong token with UNAUTHORIZED', async () => {
    const client = new AbletonClient({ port, token: 'not-the-right-token' });
    try {
      expect((await rejection(client.connect())).code).toBe('UNAUTHORIZED');
    } finally {
      client.close();
    }
  });

  it('live:check passes end to end and leaves the set as it was', async () => {
    const results: CheckResult[] = [];
    const ok = await runLiveCheck({ port, token: TOKEN }, (result) => results.push(result));
    expect(results.filter((result) => result.status !== 'ok')).toEqual([]);
    expect(ok).toBe(true);
  });

  it('core tools drive the Python script through BridgeAbletonGateway', async () => {
    const client = new AbletonClient({ port, token: TOKEN });
    const registry = createProducerRegistry();
    const ctx = { gateway: new BridgeAbletonGateway(client), newSeed: () => 42 };
    const run = async (name: string, input: unknown): Promise<Record<string, unknown>> => {
      const outcome = await registry.get(name)?.execute(ctx, input);
      if (!outcome?.ok) throw new Error(`${name}: ${JSON.stringify(outcome)}`);
      return outcome.output as Record<string, unknown>;
    };
    try {
      const { track_index } = await run('create_midi_track', { name: 'Drums' });
      const beat = await run('write_drum_pattern', { track_index, style: 'house', bars: 2 });
      expect(beat).toMatchObject({ seed: 42, bars: 2 });
      const notes = await run('get_clip_notes', { track_index });
      expect(notes.note_count).toBe(beat.notes_added);
      expect(await run('undo', {})).toEqual({ undone: true });
      const error = await registry.get('get_clip_notes')?.execute(ctx, { track_index });
      expect(error).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    } finally {
      await run('undo', {});
      client.close();
    }
  });

  it('loads an instrument, shapes it and writes chords and bass through the Python script', async () => {
    const client = new AbletonClient({ port, token: TOKEN });
    const registry = createProducerRegistry();
    const ctx = { gateway: new BridgeAbletonGateway(client), newSeed: () => 42 };
    const run = async (name: string, input: unknown): Promise<Record<string, unknown>> => {
      const outcome = await registry.get(name)?.execute(ctx, input);
      if (!outcome?.ok) throw new Error(`${name}: ${JSON.stringify(outcome)}`);
      return outcome.output as Record<string, unknown>;
    };
    const before = await client.call('get_session_info', {});
    let steps = 0;
    try {
      const keys = (await run('create_midi_track', { name: 'Keys' })).track_index;
      steps += 1;
      expect(await run('load_instrument', { track_index: keys, name: 'operator' })).toMatchObject({
        loaded: 'Operator',
      });
      steps += 1;
      expect(
        await run('set_device_parameter', {
          track_index: keys,
          device_index: 0,
          parameter: 'filter freq',
          value: '800 Hz',
        }),
      ).toMatchObject({ parameter: 'Filter Freq', from: '20.00 kHz', to: '800.0 Hz' });
      steps += 1;
      await run('write_chord_progression', {
        track_index: keys,
        key: 'A',
        progression: ['i', 'VI'],
      });
      steps += 1;
      const bass = (await run('create_midi_track', { name: 'Bass' })).track_index;
      steps += 1;
      const line = await run('write_bassline', {
        track_index: bass,
        key: 'A',
        follow_chords_from: { track_index: keys, scene_index: 0 },
        bars: 2,
      });
      steps += 1;
      expect(line.chords).toEqual(['Am', 'F']);
      const drums = await run('load_instrument', { track_index: bass, name: 'core kit' });
      expect(drums).toMatchObject({ loaded: false });
    } finally {
      for (let i = 0; i < steps; i += 1) await run('undo', {});
      const after = await client.call('get_session_info', {});
      client.close();
      expect(after.tracks.map((track) => track.name)).toEqual(
        before.tracks.map((track) => track.name),
      );
    }
  });
});

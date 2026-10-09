import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import {
  FAKE_AUDIO_FILES,
  FakeAbletonGateway,
  InMemorySampleRepository,
} from '@frequencia/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { LibraryState } from '../../shared/ipc';
import { QuickLoopService } from './quick-loop';
import { LibraryService } from './samples';

function wav(seconds: number): Buffer {
  const data = Math.round(44100 * seconds) * 2;
  const buffer = Buffer.alloc(44 + data);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + data, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(44100, 24);
  buffer.writeUInt32LE(88200, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(data, 40);
  return buffer;
}

describe('LibraryService', () => {
  let root: string;
  let service: LibraryService;
  const states: LibraryState[] = [];

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'frequencia-library-'));
    for (const [path, seconds] of [
      ['Loops/House 124 bpm.wav', 7.7],
      ['One Shots/Kick/Kick 1.wav', 0.4],
    ] as const) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), wav(seconds));
    }
    states.length = 0;
    service = new LibraryService({
      databasePath: ':memory:',
      emit: (state) => states.push(state),
    });
  });

  afterEach(() => {
    service.close();
    rmSync(root, { recursive: true, force: true });
  });

  const indexed = async (): Promise<LibraryState> => {
    for (let i = 0; i < 100; i += 1) {
      const last = states.at(-1);
      if (last?.indexing === null && last.lastResult !== null) return last;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('indexing did not finish');
  };

  it('adds a folder, indexes it in the background and searches it', async () => {
    const first = await service.addFolder(root);
    expect(first.folders.map((folder) => folder.path)).toEqual([root]);
    const done = await indexed();
    expect(done.total).toBe(2);
    expect(done.lastResult).toContain('2 nuevos');
    expect((await service.search({ kind: 'loop' })).map((sample) => sample.name)).toEqual([
      'House 124 bpm',
    ]);
  });

  it('removing a folder forgets its samples', async () => {
    await service.addFolder(root);
    await indexed();
    const after = await service.removeFolder(root);
    expect(after).toMatchObject({ folders: [], total: 0 });
    // La pantalla se entera por el evento, no solo por la respuesta.
    expect(states.at(-1)).toMatchObject({ folders: [], total: 0 });
  });
});

describe('QuickLoopService', () => {
  function setup() {
    const samples = new InMemorySampleRepository();
    samples.add('Loops/Drums/House 124 bpm.wav', 7.7);
    samples.add('Loops/Bass/Sub 124 bpm.wav', 7.7);
    samples.add('Loops/Tonal/Keys/Rhodes 124 bpm.wav', 7.7);
    FAKE_AUDIO_FILES.push(...samples.all().map((sample) => sample.path));
    const gateway = new FakeAbletonGateway({ tempo: 124, tracks: [{ name: 'Mine' }] });
    let refreshed = 0;
    const service = new QuickLoopService({
      gateway: () => Promise.resolve(gateway),
      samples: () => samples.all(),
      capabilities: () => [],
      onSetChanged: () => {
        refreshed += 1;
      },
    });
    return { gateway, service, refreshed: () => refreshed };
  }

  const request = {
    tempo: 124,
    bars: 2,
    categories: ['drums', 'bass', 'melodic'] as ('drums' | 'bass' | 'melodic')[],
    drums: 'loop' as const,
    replaceLast: false,
  };

  it('generates reproducible loops by seed and refreshes the set panel', async () => {
    const { gateway, service, refreshed } = setup();
    const result = await service.generate({ ...request, seed: 11 });
    expect(result.seed).toBe(11);
    expect(result.parts.map((part) => part.trackName)).toEqual([
      'QL Drums',
      'QL Bass',
      'QL Melodic',
    ]);
    expect(gateway.trackNames).toEqual(['Mine', 'QL Drums', 'QL Bass', 'QL Melodic']);
    expect(refreshed()).toBe(1);
    const again = await setup().service.generate({ ...request, seed: 11 });
    expect(again.parts).toEqual(result.parts);
  });

  it('shuffle replaces only the tracks of the last result', async () => {
    const { gateway, service } = setup();
    await service.generate({ ...request, seed: 1 });
    await gateway.renameTrack(1, 'QL Drums (mío)');
    await service.generate({ ...request, seed: 2, replaceLast: true });
    expect(gateway.trackNames).toEqual([
      'Mine',
      'QL Drums (mío)',
      'QL Drums',
      'QL Bass',
      'QL Melodic',
    ]);
  });

  it('plays and stops the clips of the last result', async () => {
    const { gateway, service } = setup();
    await service.generate({ ...request, seed: 3 });
    await service.play();
    expect(gateway.clip(1, 0)?.playing).toBe(true);
    await service.stop();
    expect(gateway.clip(1, 0)?.playing).toBe(false);
  });

  it('explains an empty library and categories without samples', async () => {
    const empty = new QuickLoopService({
      gateway: () => Promise.resolve(new FakeAbletonGateway()),
      samples: () => [],
      capabilities: () => [],
      onSetChanged: () => undefined,
    });
    await expect(empty.generate(request)).rejects.toThrow(/librería está vacía/);
    const { service } = setup();
    await expect(service.generate({ ...request, categories: ['fx'] })).rejects.toThrow(
      /No hay samples que sirvan para fx/,
    );
  });
});

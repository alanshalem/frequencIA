import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { SampleDatabase } from './database.js';
import { indexFolder, readDuration } from './indexer.js';

const RATE = 44100;

/** WAV PCM 16 bits mono con `seconds` de silencio. */
function wav(seconds: number): Buffer {
  const data = Math.round(RATE * seconds) * 2;
  const buffer = Buffer.alloc(44 + data);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + data, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(RATE, 24);
  buffer.writeUInt32LE(RATE * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(data, 40);
  return buffer;
}

/** AIFF mono 16 bits (la frecuencia va como float de 80 bits: 44100 = 400E AC44 0…). */
function aiff(seconds: number): Buffer {
  const frames = Math.round(RATE * seconds);
  const comm = Buffer.alloc(26);
  comm.write('COMM', 0);
  comm.writeUInt32BE(18, 4);
  comm.writeUInt16BE(1, 8);
  comm.writeUInt32BE(frames, 10);
  comm.writeUInt16BE(16, 14);
  Buffer.from([0x40, 0x0e, 0xac, 0x44, 0, 0, 0, 0, 0, 0]).copy(comm, 16);
  const ssnd = Buffer.alloc(16 + frames * 2);
  ssnd.write('SSND', 0);
  ssnd.writeUInt32BE(8 + frames * 2, 4);
  const form = Buffer.alloc(12);
  form.write('FORM', 0);
  form.writeUInt32BE(4 + comm.length + ssnd.length, 4);
  form.write('AIFF', 8);
  return Buffer.concat([form, comm, ssnd]);
}

let root: string;
let database: SampleDatabase;

function file(relativePath: string, content: Buffer): string {
  const path = join(root, relativePath);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return path;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'frequencia-samples-'));
  database = new SampleDatabase(':memory:');
  database.addFolder(root);
  file('Loops/Drums/Full/Deep House 120 bpm.wav', wav(8));
  file('Loops/Tonal/Keys/Rhodes Am 90 bpm.aif', aiff(2));
  file('One Shots/Drums/Kick/Kick 808.wav', wav(0.4));
  file('One Shots/Drums/Hihat/Hat Closed.WAV', wav(0.1));
  file('Readme.txt', Buffer.from('not audio'));
});

afterEach(() => {
  database.close();
  rmSync(root, { recursive: true, force: true });
});

describe('readDuration', () => {
  it('reads WAV and AIFF headers, and returns null for broken files', async () => {
    expect(await readDuration(join(root, 'Loops/Drums/Full/Deep House 120 bpm.wav'))).toBeCloseTo(
      8,
    );
    expect(await readDuration(join(root, 'Loops/Tonal/Keys/Rhodes Am 90 bpm.aif'))).toBeCloseTo(2);
    expect(await readDuration(file('Broken.wav', Buffer.from('RIFF....')))).toBeNull();
  });
});

describe('indexFolder', () => {
  it('indexes audio files with what their path and header say', async () => {
    const progress: number[] = [];
    const result = await indexFolder(database, root, {
      onProgress: (p) => progress.push(p.scanned),
    });
    expect(result).toEqual({ added: 4, updated: 0, removed: 0, unchanged: 0, unreadable: 0 });
    expect(progress.at(-1)).toBe(4);
    const [keys] = await database.search({ text: 'rhodes' });
    expect(keys).toMatchObject({
      name: 'Rhodes Am 90 bpm',
      root,
      tags: ['loops', 'tonal', 'keys'],
      bpm: 90,
      key: 'Am',
      kind: 'loop',
      category: 'melodic',
      drum: null,
    });
    expect(keys?.durationSec).toBeCloseTo(2);
    expect(database.folders()).toEqual([
      { path: root, sampleCount: 4, indexedAt: expect.any(Number) as number },
    ]);
  });

  it('re-indexes only what changed and forgets deleted files', async () => {
    await indexFolder(database, root);
    const touched = file('One Shots/Drums/Kick/Kick 808.wav', wav(0.5));
    utimesSync(touched, new Date(), new Date(Date.now() + 5000));
    rmSync(join(root, 'One Shots/Drums/Hihat/Hat Closed.WAV'));
    file('Loops/Bass/Sub 124 bpm.wav', wav(4));
    const read: string[] = [];
    const result = await indexFolder(database, root, {
      readDuration: (path) => {
        read.push(path);
        return Promise.resolve(1);
      },
    });
    expect(result).toEqual({ added: 1, updated: 1, removed: 1, unchanged: 2, unreadable: 0 });
    expect(read).toHaveLength(2);
    expect(await database.count()).toBe(4);
  });

  it('can be cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(indexFolder(database, root, { signal: controller.signal })).rejects.toThrow();
  });
});

describe('SampleDatabase', () => {
  beforeEach(async () => {
    await indexFolder(database, root);
  });

  it('searches by words, kind, category, drum voice, tempo and key', async () => {
    const names = async (query: Parameters<SampleDatabase['search']>[0]): Promise<string[]> =>
      (await database.search(query)).map((sample) => sample.name);
    expect(await names({ kind: 'one-shot' })).toEqual(['Hat Closed', 'Kick 808']);
    expect(await names({ drum: 'kick' })).toEqual(['Kick 808']);
    expect(await names({ category: 'drums', kind: 'loop' })).toEqual(['Deep House 120 bpm']);
    expect(await names({ bpmMin: 85, bpmMax: 95 })).toEqual(['Rhodes Am 90 bpm']);
    expect(await names({ key: 'am' })).toEqual(['Rhodes Am 90 bpm']);
    expect(await names({ text: 'drums house' })).toEqual(['Deep House 120 bpm']);
    expect(await names({ text: '100%_x' })).toEqual([]);
    expect(await names({ limit: 1 })).toHaveLength(1);
  });

  it('gets by id and removes a folder with its samples', async () => {
    const [kick] = await database.search({ drum: 'kick' });
    expect(await database.get(kick?.id ?? 0)).toEqual(kick);
    expect(await database.get(9999)).toBeNull();
    database.removeFolder(root);
    expect(await database.count()).toBe(0);
    expect(database.folders()).toEqual([]);
  });

  it('opens read-only for other processes (MCP server)', async () => {
    const path = join(root, 'library.db');
    const writer = new SampleDatabase(path);
    writer.addFolder(root);
    await indexFolder(writer, root);
    const reader = new SampleDatabase(path, { readOnly: true });
    expect(await reader.count()).toBe(4);
    expect(() => {
      reader.addFolder('/other');
    }).toThrow();
    reader.close();
    writer.close();
  });
});

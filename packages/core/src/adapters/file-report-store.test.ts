import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { buildMixReport, type MixReport } from '../domain/report.js';
import { FileReportStore } from './file-report-store.js';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'frequencia-reports-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const report = (setName: string | null, generatedAt: string): MixReport =>
  buildMixReport({ setName, generatedAt, notes: [`at ${generatedAt}`] });

describe('FileReportStore', () => {
  it('writes <timestamp>.json and <timestamp>.md, creating the folder', async () => {
    const target = join(dir, 'nested', 'reports');
    const saved = await new FileReportStore(target).save(
      report('Song', '2026-01-02T03:04:05.678Z'),
    );
    expect(saved.id).toBe('2026-01-02T03-04-05-678Z');
    expect(saved.jsonPath).toBe(join(target, '2026-01-02T03-04-05-678Z.json'));
    expect(saved.markdownPath).toBe(join(target, '2026-01-02T03-04-05-678Z.md'));
    expect((await readdir(target)).sort()).toEqual([
      '2026-01-02T03-04-05-678Z.json',
      '2026-01-02T03-04-05-678Z.md',
    ]);
    const json = await readFile(saved.jsonPath, 'utf8');
    expect(JSON.parse(json)).toMatchObject({ setName: 'Song' });
    expect(json).not.toContain('\r');
    expect(await readFile(saved.markdownPath, 'utf8')).toContain('# Technical mix report');
  });

  it('never overwrites a report saved in the same millisecond', async () => {
    const store = new FileReportStore(dir);
    const first = await store.save(report('A', '2026-01-02T03:04:05.678Z'));
    const second = await store.save(report('A', '2026-01-02T03:04:05.678Z'));
    expect(second.id).not.toBe(first.id);
    expect(await readdir(dir)).toHaveLength(4);
  });

  it('treats the second report of the same millisecond as the latest', async () => {
    const store = new FileReportStore(dir);
    await store.save({ ...report('A', '2026-01-02T03:04:05.678Z'), notes: ['first'] });
    await store.save({ ...report('A', '2026-01-02T03:04:05.678Z'), notes: ['second'] });
    expect((await store.latest('A'))?.notes).toEqual(['second']);
  });

  it('returns the latest report of the set, ignoring other sets', async () => {
    const store = new FileReportStore(dir);
    await store.save(report('A', '2026-01-01T00:00:00.000Z'));
    await store.save(report('A', '2026-01-03T00:00:00.000Z'));
    await store.save(report('B', '2026-01-04T00:00:00.000Z'));
    expect((await store.latest('A'))?.generatedAt).toBe('2026-01-03T00:00:00.000Z');
    expect((await store.latest('B'))?.generatedAt).toBe('2026-01-04T00:00:00.000Z');
  });

  it('matches an unnamed set with null', async () => {
    const store = new FileReportStore(dir);
    await store.save(report(null, '2026-01-01T00:00:00.000Z'));
    expect((await store.latest(null))?.generatedAt).toBe('2026-01-01T00:00:00.000Z');
    expect(await store.latest('A')).toBeNull();
  });

  it('returns null when the folder does not exist or is empty', async () => {
    expect(await new FileReportStore(join(dir, 'missing')).latest('A')).toBeNull();
    expect(await new FileReportStore(dir).latest('A')).toBeNull();
  });

  it('skips corrupt or foreign files', async () => {
    const store = new FileReportStore(dir);
    await store.save(report('A', '2026-01-01T00:00:00.000Z'));
    await writeFile(join(dir, '2026-02-01T00-00-00-000Z.json'), '{not json');
    await writeFile(join(dir, '2026-03-01T00-00-00-000Z.json'), '{"setName":"A"}');
    await writeFile(join(dir, 'notes.txt'), 'x');
    expect((await store.latest('A'))?.generatedAt).toBe('2026-01-01T00:00:00.000Z');
  });
});

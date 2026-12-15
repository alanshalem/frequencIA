import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

interface BuildProbe {
  AMXD_PATH: string;
  PATCHER_PATH: string;
  buildAmxd: (patcherJson: string) => Buffer;
  parseAmxd: (bytes: Buffer) => { deviceType: string; patcher: unknown };
}

// scripts/build-probe.mjs es JS plano (sin tipos): se importa por URL y se tipa acá.
const script = join(import.meta.dirname, '..', '..', '..', 'scripts', 'build-probe.mjs');
const { AMXD_PATH, PATCHER_PATH, buildAmxd, parseAmxd } = (await import(
  pathToFileURL(script).href
)) as BuildProbe;

interface Box {
  box: {
    maxclass: string;
    text?: string;
    varname?: string;
    saved_attribute_attributes?: { valueof: { parameter_longname: string } };
  };
}
interface Patcher {
  patcher: { boxes: Box[]; devicewidth: number };
}

const PATCHER = await readFile(PATCHER_PATH, 'utf8');

describe('build-probe container', () => {
  it('writes ampf/aaaa, meta and ptch chunks with exact little-endian lengths', () => {
    const bytes = buildAmxd(PATCHER);
    expect(bytes.toString('ascii', 0, 4)).toBe('ampf');
    expect(bytes.readUInt32LE(4)).toBe(4);
    expect(bytes.toString('ascii', 8, 12)).toBe('aaaa');
    expect(bytes.toString('ascii', 12, 16)).toBe('meta');
    expect(bytes.readUInt32LE(16)).toBe(4);
    expect(bytes.subarray(20, 24)).toEqual(Buffer.alloc(4));
    expect(bytes.toString('ascii', 24, 28)).toBe('ptch');
    const length = bytes.readUInt32LE(28);
    expect(28 + 4 + length).toBe(bytes.length);
    expect(bytes.at(-1)).toBe(0);
  });

  it('round-trips: the embedded JSON equals patcher.json and the type is audio effect', () => {
    const parsed = parseAmxd(buildAmxd(PATCHER));
    expect(parsed.deviceType).toBe('aaaa');
    expect(parsed.patcher).toEqual(JSON.parse(PATCHER));
  });

  it('is deterministic, even if the patcher is reformatted', () => {
    const compact = JSON.stringify(JSON.parse(PATCHER));
    expect(buildAmxd(compact).equals(buildAmxd(PATCHER))).toBe(true);
  });

  it('rejects truncated, mis-ordered or unknown containers', () => {
    const bytes = buildAmxd(PATCHER);
    expect(() => parseAmxd(bytes.subarray(0, bytes.length - 10))).toThrow(/overruns/);
    expect(() => parseAmxd(bytes.subarray(0, 5))).toThrow(/truncated/);
    expect(() => parseAmxd(bytes.subarray(12))).toThrow();
    const wrongType = Buffer.from(bytes);
    wrongType.write('zzzz', 8, 'ascii');
    expect(() => parseAmxd(wrongType)).toThrow(/unknown device type/);
  });

  it('keeps the checked-in .amxd in sync with patcher.json', async () => {
    const onDisk = await readFile(AMXD_PATH);
    expect(onDisk.equals(buildAmxd(PATCHER))).toBe(true);
  });
});

describe('probe patcher', () => {
  const { patcher } = JSON.parse(PATCHER) as Patcher;
  const boxes = patcher.boxes.map(({ box }) => box);

  it('declares GenExpr functions before any statement, without a `function` keyword', () => {
    // Max 9 rejected the opposite in Live 12.4.16: "declaration missing arguments or semicolon".
    const codes = JSON.stringify(patcher).match(/"code":"((?:[^"\\]|\\.)*)"/g) ?? [];
    expect(codes.length).toBeGreaterThan(0);
    for (const raw of codes) {
      const code = JSON.parse(`{${raw}}`) as { code: string };
      const statements = code.code
        .split('\n')
        .filter((line) => line.trim() && !line.trim().startsWith('//'));
      expect(statements.some((line) => /^\s*function\b/.test(line))).toBe(false);
      const firstDeclaration = statements.findIndex((line) =>
        /^\s*(History|Param|Data|Buffer)\b/.test(line),
      );
      const lastFunction = statements
        .map((line) => /^\w+\([^)]*\)\s*\{\s*$/.test(line))
        .lastIndexOf(true);
      expect(lastFunction).toBeLessThan(firstDeclaration);
    }
  });

  it('passes audio through plugin~ -> plugout~ and sends OSC over udpsend', () => {
    const texts = boxes.map((box) => box.text);
    expect(texts).toContain('plugin~');
    expect(texts).toContain('plugout~');
    expect(texts.some((text) => text?.startsWith('udpsend 127.0.0.1 '))).toBe(true);
    expect(texts).toContain('prepend /frequencia/probe');
  });

  it('exposes probe_id and port as automatable Live parameters', () => {
    const names = boxes
      .filter((box) => box.maxclass === 'live.numbox')
      .map((box) => box.saved_attribute_attributes?.valueof.parameter_longname);
    expect(names.sort()).toEqual(['port', 'probe_id']);
  });

  it('fits Live limits: int probe_id within 0..255, port as a float parameter', () => {
    // Live 12.4.16 rejected probe_id 4242: Max for Live int parameters only span 0..255.
    const byName = new Map(
      boxes
        .filter((box) => box.maxclass === 'live.numbox')
        .map((box) => {
          const valueof = box.saved_attribute_attributes?.valueof as unknown as Record<
            string,
            unknown
          >;
          return [valueof.parameter_longname, valueof] as const;
        }),
    );
    expect(byName.get('probe_id')).toMatchObject({ parameter_type: 1, parameter_mmin: 0 });
    expect(Number(byName.get('probe_id')?.parameter_mmax)).toBeLessThanOrEqual(255);
    expect(byName.get('port')).toMatchObject({ parameter_type: 0, parameter_mmax: 65535 });
  });
});

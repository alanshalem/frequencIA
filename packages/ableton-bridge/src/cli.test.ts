import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { runCli } from './cli.js';
import { remoteScriptDir } from './installation.js';
import { error, FakeLiveServer, HELLO_RESULT, ok } from './testing/fake-live-server.js';

let root: string;
let server: FakeLiveServer;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'frequencia-cli-'));
  server = await FakeLiveServer.start((request, reply) => {
    if (request.cmd === 'hello') reply(ok(request, HELLO_RESULT));
    else if (request.cmd === 'set_tempo') reply(ok(request, { tempo: request.params.tempo }));
    else reply(error(request, 'NOT_FOUND', `unknown command: ${request.cmd}`));
  });
});

afterEach(async () => {
  await server.close();
  await rm(root, { recursive: true, force: true });
});

async function run(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  // --user-library a una carpeta vacía: el test nunca lee la config real del usuario.
  const code = await runCli([...argv, '--user-library', root], {
    out: (line) => out.push(line),
    err: (line) => err.push(line),
  });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

describe('runCli', () => {
  it('ping prints Live version and capabilities', async () => {
    const result = await run('ping', '--port', String(server.port));
    expect(result.code).toBe(0);
    expect(result.out).toContain('Ableton Live 12.2.5');
    expect(result.out).toContain('extended_notes, undo_steps');
  });

  it('call sends JSON params and prints the result', async () => {
    const result = await run('call', 'set_tempo', '{"tempo":124}', '--port', String(server.port));
    expect(result.code).toBe(0);
    expect(JSON.parse(result.out)).toEqual({ tempo: 124 });
    expect(server.requests.at(-1)?.params).toEqual({ tempo: 124 });
  });

  it('call prints protocol errors with their code and exits 1', async () => {
    const result = await run('call', 'nope', '--port', String(server.port));
    expect(result.code).toBe(1);
    expect(result.err).toBe('ERROR NOT_FOUND: unknown command: nope');
  });

  it.each([
    [['call', 'set_tempo', '{bad'], 'JSON válido'],
    [['call', 'set_tempo', '[1]'], 'objeto JSON'],
    [['call'], 'Falta el nombre'],
    [['frobnicate'], 'Comando desconocido'],
    [['ping', '--port', 'abc'], 'Puerto inválido'],
    [['ping', '--bogus'], 'bogus'],
  ])('usage error %j exits 2', async (argv, message) => {
    const result = await run(...argv);
    expect(result.code).toBe(2);
    expect(result.err).toContain(message);
    expect(result.err).toContain('Uso:');
  });

  it('--help prints usage and exits 0', async () => {
    const result = await run('--help');
    expect(result.code).toBe(0);
    expect(result.out).toContain('Uso:');
  });

  it('reports a connection error when Live is not listening', async () => {
    const port = server.port;
    await server.close();
    const result = await run('ping', '--port', String(port));
    expect(result.code).toBe(1);
    expect(result.err).toMatch(/^ERROR CONNECTION: /);
  });

  it('install copies the repo Remote Script into the User Library', async () => {
    await mkdir(root, { recursive: true });
    const result = await run('install');
    expect(result.code).toBe(0);
    const files = await readdir(remoteScriptDir(root));
    expect(files).toEqual(
      expect.arrayContaining(['__init__.py', 'surface.py', 'schemas', 'frequencia.json']),
    );
    expect(result.out).not.toMatch(/token/i);
  });

  it('install also copies the FrequencIA Probe device into Presets/Audio Effects/Max Audio Effect', async () => {
    const result = await run('install');
    expect(result.code).toBe(0);
    const presets = await readdir(join(root, 'Presets', 'Audio Effects', 'Max Audio Effect'));
    expect(presets).toEqual(['FrequencIA Probe.amxd']);
    expect(result.out).toContain('FrequencIA Probe.amxd');
  });

  it('ping uses port and token from the installed config', async () => {
    await run('install', '--port', String(server.port));
    const result = await run('ping');
    expect(result.code).toBe(0);
    expect(server.requests[0]?.params).toHaveProperty('token');
  });
});

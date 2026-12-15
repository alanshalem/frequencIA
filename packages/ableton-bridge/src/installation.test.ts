import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  CONFIG_FILENAME,
  DEFAULT_PORT,
  findUserLibrary,
  installProbeDevice,
  installRemoteScript,
  probeDeviceDir,
  readScriptConfig,
  remoteScriptDir,
  userLibraryCandidates,
} from './installation.js';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'frequencia-install-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function writeFiles(base: string, files: Record<string, string>): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(base, path, '..'), { recursive: true });
    await writeFile(join(base, path), content);
  }
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

async function setup(): Promise<{ userLibrary: string; sourceDir: string; schemasDir: string }> {
  const userLibrary = join(root, 'User Library');
  const sourceDir = join(root, 'src', 'FrequencIA');
  const schemasDir = join(root, 'schemas');
  await mkdir(userLibrary, { recursive: true });
  await writeFiles(sourceDir, {
    '__init__.py': 'init',
    'handlers/song.py': 'song',
    '__pycache__/song.cpython-312.pyc': 'bytecode',
    'logs/frequencia.log': 'dev log',
    'schemas/stale.schema.json': '{}',
    [CONFIG_FILENAME]: '{"port": 1}',
  });
  await writeFiles(schemasDir, { 'hello.schema.json': '{"h":1}', 'README.md': 'ignore me' });
  return { userLibrary, sourceDir, schemasDir };
}

describe('userLibraryCandidates', () => {
  it('lists Documents and OneDrive on Windows', () => {
    expect(userLibraryCandidates('win32', 'C:\\Users\\ana')).toEqual([
      join('C:\\Users\\ana', 'Documents', 'Ableton', 'User Library'),
      join('C:\\Users\\ana', 'OneDrive', 'Documents', 'Ableton', 'User Library'),
    ]);
  });

  it('uses ~/Music on macOS and nothing elsewhere', () => {
    expect(userLibraryCandidates('darwin', '/Users/ana')).toEqual([
      join('/Users/ana', 'Music', 'Ableton', 'User Library'),
    ]);
    expect(userLibraryCandidates('linux', '/home/ana')).toEqual([]);
  });
});

describe('findUserLibrary', () => {
  it('returns the first existing candidate', async () => {
    const second = join(root, 'b');
    await mkdir(second);
    await expect(findUserLibrary([join(root, 'a'), second])).resolves.toBe(second);
  });

  it('returns null when none exists', async () => {
    await expect(findUserLibrary([join(root, 'missing')])).resolves.toBeNull();
  });
});

describe('installRemoteScript', () => {
  it('copies the script without dev artifacts, plus the command schemas', async () => {
    const paths = await setup();
    const result = await installRemoteScript(paths);

    const target = remoteScriptDir(paths.userLibrary);
    expect(result.scriptDir).toBe(target);
    expect((await readdir(target)).sort()).toEqual(
      ['__init__.py', CONFIG_FILENAME, 'handlers', 'schemas'].sort(),
    );
    expect(await readFile(join(target, 'handlers', 'song.py'), 'utf8')).toBe('song');
    expect(await readdir(join(target, 'schemas'))).toEqual(['hello.schema.json']);
  });

  it('writes a config with the port and a fresh random token', async () => {
    const paths = await setup();
    const { token } = await installRemoteScript({ ...paths, port: 9900 });

    expect(token).toMatch(/^[\w-]{43}$/);
    await expect(readScriptConfig(remoteScriptDir(paths.userLibrary))).resolves.toEqual({
      port: 9900,
      token,
    });
  });

  it('keeps the existing token and logs on reinstall but removes stale files', async () => {
    const paths = await setup();
    const first = await installRemoteScript(paths);
    const target = remoteScriptDir(paths.userLibrary);
    await writeFiles(target, { 'old_module.py': 'stale', 'logs/frequencia.log': 'live log' });

    const second = await installRemoteScript(paths);

    expect(second.token).toBe(first.token);
    expect(await exists(join(target, 'old_module.py'))).toBe(false);
    expect(await readFile(join(target, 'logs', 'frequencia.log'), 'utf8')).toBe('live log');
  });

  it('defaults to port 9877', async () => {
    const paths = await setup();
    await installRemoteScript(paths);
    const config = await readScriptConfig(remoteScriptDir(paths.userLibrary));
    expect(config?.port).toBe(DEFAULT_PORT);
  });

  it('fails clearly when the User Library does not exist', async () => {
    const paths = await setup();
    await expect(
      installRemoteScript({ ...paths, userLibrary: join(root, 'nope') }),
    ).rejects.toThrow(/User Library not found/);
  });
});

describe('readScriptConfig', () => {
  it('returns null when the script has no config', async () => {
    await expect(readScriptConfig(root)).resolves.toBeNull();
  });

  it('rejects an invalid config', async () => {
    await writeFile(join(root, CONFIG_FILENAME), '{"port": 80}');
    await expect(readScriptConfig(root)).rejects.toThrow(CONFIG_FILENAME);
  });
});

describe('installProbeDevice', () => {
  async function amxd(content = 'amxd-bytes'): Promise<string> {
    const path = join(root, 'src', 'FrequencIA Probe.amxd');
    await mkdir(join(root, 'src'), { recursive: true });
    await writeFile(path, Buffer.from(content));
    return path;
  }

  it('copies the .amxd into Presets/Audio Effects/Max Audio Effect of the User Library', async () => {
    const { userLibrary } = await setup();
    const result = await installProbeDevice({ userLibrary, amxdPath: await amxd() });

    expect(result.devicePath).toBe(
      join(userLibrary, 'Presets', 'Audio Effects', 'Max Audio Effect', 'FrequencIA Probe.amxd'),
    );
    expect(probeDeviceDir(userLibrary)).toBe(
      join(userLibrary, 'Presets', 'Audio Effects', 'Max Audio Effect'),
    );
    expect((await readFile(result.devicePath)).toString()).toBe('amxd-bytes');
  });

  it('overwrites an older copy and leaves other presets in the folder alone', async () => {
    const { userLibrary } = await setup();
    await installProbeDevice({ userLibrary, amxdPath: await amxd('old') });
    const other = join(probeDeviceDir(userLibrary), 'Mine.amxd');
    await writeFile(other, 'mine');

    const result = await installProbeDevice({ userLibrary, amxdPath: await amxd('new') });

    expect((await readFile(result.devicePath)).toString()).toBe('new');
    expect(await readFile(other, 'utf8')).toBe('mine');
  });

  it('fails clearly when the User Library or the .amxd is missing, writing nothing', async () => {
    const { userLibrary } = await setup();
    await expect(
      installProbeDevice({ userLibrary: join(root, 'nope'), amxdPath: await amxd() }),
    ).rejects.toThrow(/User Library not found/);
    await expect(
      installProbeDevice({ userLibrary, amxdPath: join(root, 'missing.amxd') }),
    ).rejects.toThrow(/pnpm probe:build|not found/);
    expect(await exists(join(userLibrary, 'Presets'))).toBe(false);
  });

  it('leaves installRemoteScript untouched: it never writes presets by itself', async () => {
    const paths = await setup();
    await installRemoteScript(paths);
    expect(await exists(join(paths.userLibrary, 'Presets'))).toBe(false);
  });
});

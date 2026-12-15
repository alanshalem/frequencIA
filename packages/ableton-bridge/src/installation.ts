import { randomBytes } from 'node:crypto';
import { cp, copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { z } from 'zod';

import { DEFAULT_PORT } from './client.js';

export { DEFAULT_PORT };
export const REMOTE_SCRIPT_NAME = 'FrequencIA';
export const CONFIG_FILENAME = 'frequencia.json';
const SCHEMAS_DIRNAME = 'schemas';
const SCHEMA_SUFFIX = '.schema.json';
// Se conservan entre reinstalaciones: el log de Live y el token ya conocido por los clientes.
const PRESERVED_ON_REINSTALL = new Set(['logs', CONFIG_FILENAME]);
// Artefactos de desarrollo que no se copian a Live.
const NOT_COPIED = new Set(['__pycache__', 'logs', SCHEMAS_DIRNAME, CONFIG_FILENAME]);

/** Espejo de remote-script/FrequencIA/config.py (`load_config`). */
export const scriptConfigSchema = z.strictObject({
  port: z.int().min(1024).max(65535),
  token: z.string().min(16).optional(),
});
export type ScriptConfig = z.infer<typeof scriptConfigSchema>;

/** Ubicaciones por defecto de la User Library de Live. */
export function userLibraryCandidates(platform: NodeJS.Platform, home: string): string[] {
  // TODO(phase-3): leer Library.cfg de las preferencias de Live para User Libraries movidas.
  if (platform === 'win32') {
    return [
      join(home, 'Documents', 'Ableton', 'User Library'),
      join(home, 'OneDrive', 'Documents', 'Ableton', 'User Library'),
    ];
  }
  if (platform === 'darwin') return [join(home, 'Music', 'Ableton', 'User Library')];
  return [];
}

export async function findUserLibrary(candidates: string[]): Promise<string | null> {
  for (const candidate of candidates) {
    if (await isDirectory(candidate)) return candidate;
  }
  return null;
}

export function remoteScriptDir(userLibrary: string): string {
  return join(userLibrary, 'Remote Scripts', REMOTE_SCRIPT_NAME);
}

export async function readScriptConfig(scriptDir: string): Promise<ScriptConfig | null> {
  const path = join(scriptDir, CONFIG_FILENAME);
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
  const parsed = scriptConfigSchema.safeParse(JSON.parse(text));
  if (!parsed.success) throw new Error(`${path} is invalid: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

export interface InstallOptions {
  userLibrary: string;
  /** Carpeta remote-script/FrequencIA (en la app empaquetada, dentro de resources). */
  sourceDir: string;
  /** Carpeta protocol/schemas/commands. */
  schemasDir: string;
  port?: number;
}

export interface InstallResult {
  scriptDir: string;
  configPath: string;
  token: string;
}

export async function installRemoteScript(options: InstallOptions): Promise<InstallResult> {
  if (!(await isDirectory(options.userLibrary))) {
    throw new Error(
      `Ableton User Library not found at ${options.userLibrary}. ` +
        'Open Live once, or pass the folder configured in Preferences → Library.',
    );
  }
  const scriptDir = remoteScriptDir(options.userLibrary);
  const previous = await readScriptConfig(scriptDir).catch(() => null);

  await mkdir(scriptDir, { recursive: true });
  for (const entry of await readdir(scriptDir)) {
    if (!PRESERVED_ON_REINSTALL.has(entry)) {
      await rm(join(scriptDir, entry), { recursive: true, force: true });
    }
  }
  await cp(options.sourceDir, scriptDir, {
    recursive: true,
    filter: (source) => source === options.sourceDir || !NOT_COPIED.has(basename(source)),
  });
  await copySchemas(options.schemasDir, join(scriptDir, SCHEMAS_DIRNAME));

  const token = previous?.token ?? randomBytes(32).toString('base64url');
  const config: ScriptConfig = { port: options.port ?? DEFAULT_PORT, token };
  const configPath = join(scriptDir, CONFIG_FILENAME);
  // 0o600: solo el usuario puede leer el token (Windows ignora el modo).
  await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  return { scriptDir, configPath, token };
}

/** Carpeta de la User Library donde Live muestra los presets de Max Audio Effect. */
export function probeDeviceDir(userLibrary: string): string {
  return join(userLibrary, 'Presets', 'Audio Effects', 'Max Audio Effect');
}

export interface InstallProbeOptions {
  userLibrary: string;
  /** m4l/probe/FrequencIA Probe.amxd (se genera con `node scripts/build-probe.mjs`). */
  amxdPath: string;
}

/** Copia el device de Max for Live "FrequencIA Probe" a la User Library, para `browser_search`. */
export async function installProbeDevice(
  options: InstallProbeOptions,
): Promise<{ devicePath: string }> {
  if (!(await isDirectory(options.userLibrary))) {
    throw new Error(`Ableton User Library not found at ${options.userLibrary}.`);
  }
  if (!(await isFile(options.amxdPath))) {
    throw new Error(
      `${options.amxdPath} not found: build it with \`node scripts/build-probe.mjs\`.`,
    );
  }
  const dir = probeDeviceDir(options.userLibrary);
  await mkdir(dir, { recursive: true });
  const devicePath = join(dir, basename(options.amxdPath));
  await copyFile(options.amxdPath, devicePath);
  return { devicePath };
}

async function copySchemas(from: string, to: string): Promise<void> {
  await mkdir(to, { recursive: true });
  for (const file of await readdir(from)) {
    if (file.endsWith(SCHEMA_SUFFIX)) await cp(join(from, file), join(to, file));
  }
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

function isNotFound(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

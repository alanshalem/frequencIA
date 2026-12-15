import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';

import {
  findLivePreferences,
  findUserLibrary,
  installProbeDevice,
  installRemoteScript,
  readUserLibraryFromPreferences,
  remoteScriptDir,
  userLibraryCandidates,
} from '@frequencia/ableton-bridge';

import type { LibraryDetection } from '../../shared/ipc';

export interface LibraryEnvironment {
  platform: NodeJS.Platform;
  home: string;
  appData: string | undefined;
}

export const systemEnvironment = (): LibraryEnvironment => ({
  platform: process.platform,
  home: homedir(),
  appData: process.env.APPDATA,
});

/**
 * Dónde está la User Library: primero lo que dice Live (Library.cfg de la versión más
 * nueva), después las rutas por defecto. Live solo escanea Remote Scripts si tiene una
 * User Library configurada, así que eso se reporta aparte.
 */
export async function detectLibrary(
  env: LibraryEnvironment = systemEnvironment(),
): Promise<LibraryDetection> {
  const [latest] = await findLivePreferences(env.platform, env.home, env.appData);
  const fromLive = latest === undefined ? null : await readUserLibraryFromPreferences(latest);
  const userLibrary =
    fromLive?.path ?? (await findUserLibrary(userLibraryCandidates(env.platform, env.home)));
  return {
    userLibrary,
    configuredInLive: fromLive?.configured ?? false,
    liveVersion: latest?.version ?? null,
    scriptInstalled:
      userLibrary !== null && existsSync(join(remoteScriptDir(userLibrary), '__init__.py')),
  };
}

/** Acepta la carpeta "User Library" o la que la contiene (Documents/Ableton). */
export function normalizeLibraryChoice(folder: string): string {
  if (basename(folder) === 'User Library') return folder;
  const nested = join(folder, 'User Library');
  return existsSync(nested) ? nested : folder;
}

export interface ScriptSources {
  sourceDir: string;
  schemasDir: string;
  /** La sonda de Max for Live; si no está (build sin ella), se instala solo el Remote Script. */
  amxdPath?: string;
}

export async function installScript(
  userLibrary: string,
  sources: ScriptSources,
): Promise<{ scriptDir: string; probePath: string | null }> {
  const { amxdPath, ...script } = sources;
  const { scriptDir } = await installRemoteScript({ userLibrary, ...script });
  if (amxdPath === undefined || !existsSync(amxdPath)) return { scriptDir, probePath: null };
  const { devicePath } = await installProbeDevice({ userLibrary, amxdPath });
  return { scriptDir, probePath: devicePath };
}

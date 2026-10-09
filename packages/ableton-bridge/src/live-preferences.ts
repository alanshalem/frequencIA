import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

/*
 * Dónde guarda Live la User Library: Library.cfg en la carpeta de preferencias de cada
 * versión. Formatos vistos en Live 12.4.1:
 *   sin configurar:  <UserLibrary />
 *   configurada:     <UserLibrary><LibraryProject Id="0"> ... <ProjectName Value="User Library" />
 *                    <ProjectPath Value="C:/Users/x/Documents/Ableton" /> ...
 * Sin User Library configurada, Live NO escanea los Remote Scripts (verificado).
 */

export interface LivePreferences {
  /** Por ejemplo "12.4.1". */
  version: string;
  dir: string;
}

export interface UserLibraryInCfg {
  configured: boolean;
  path: string | null;
}

const LIVE_DIR = /^Live (\d+(?:\.\d+)*)/;

/** Carpetas de preferencias de Live instaladas, de la versión más nueva a la más vieja. */
export async function findLivePreferences(
  platform: NodeJS.Platform,
  home: string,
  appData: string | undefined,
): Promise<LivePreferences[]> {
  const root =
    platform === 'win32'
      ? appData === undefined
        ? null
        : join(appData, 'Ableton')
      : platform === 'darwin'
        ? join(home, 'Library', 'Preferences', 'Ableton')
        : null;
  if (root === null) return [];
  let entries: string[];
  try {
    entries = await readdir(root);
  } catch {
    return [];
  }
  return entries
    .map((name) => ({ name, match: LIVE_DIR.exec(name) }))
    .filter((entry): entry is { name: string; match: RegExpExecArray } => entry.match !== null)
    .map(({ name, match }) => ({
      version: match[1] ?? '',
      // En Windows la config está en "Live x.y.z/Preferences"; en macOS, en "Live x.y.z".
      dir: platform === 'win32' ? join(root, name, 'Preferences') : join(root, name),
    }))
    .sort((a, b) => compareVersions(b.version, a.version));
}

export function parseUserLibrary(libraryCfg: string): UserLibraryInCfg {
  const block = /<UserLibrary>([\s\S]*?)<\/UserLibrary>/.exec(libraryCfg)?.[1];
  if (block === undefined) return { configured: false, path: null };
  const parent = /<ProjectPath Value="([^"]*)"/.exec(block)?.[1];
  const name = /<ProjectName Value="([^"]*)"/.exec(block)?.[1];
  if (parent === undefined || parent === '' || name === undefined || name === '') {
    return { configured: false, path: null };
  }
  return { configured: true, path: join(decodeXml(parent), decodeXml(name)) };
}

export async function readUserLibraryFromPreferences(
  preferences: LivePreferences,
): Promise<UserLibraryInCfg> {
  try {
    return parseUserLibrary(await readFile(join(preferences.dir, 'Library.cfg'), 'utf8'));
  } catch {
    return { configured: false, path: null };
  }
}

function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function decodeXml(value: string): string {
  return value
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

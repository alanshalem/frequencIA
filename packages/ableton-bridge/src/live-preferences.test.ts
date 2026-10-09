import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  findLivePreferences,
  parseUserLibrary,
  readUserLibraryFromPreferences,
} from './live-preferences.js';

// Recortes reales de Library.cfg de Live 12.4.1 (Windows).
const NOT_CONFIGURED = `<?xml version="1.0" encoding="UTF-8"?>
<Ableton MajorVersion="5" MinorVersion="12.0_12402" Creator="Ableton Live 12.4.1">
	<ContentLibrary>
		<UserLibrary />
		<SliceInfoList />
	</ContentLibrary>
</Ableton>`;

const CONFIGURED = `<?xml version="1.0" encoding="UTF-8"?>
<Ableton MajorVersion="5" MinorVersion="12.0_12402" Creator="Ableton Live 12.4.1">
	<ContentLibrary>
		<UserLibrary>
			<LibraryProject Id="0">
				<ProjectLocation />
				<ProjectName Value="User Library" />
				<ProjectPath Value="C:/Users/alans/Documents/Ableton" />
			</LibraryProject>
		</UserLibrary>
		<SliceInfoList />
	</ContentLibrary>
</Ableton>`;

describe('parseUserLibrary', () => {
  it('detects that Live has no User Library configured', () => {
    expect(parseUserLibrary(NOT_CONFIGURED)).toEqual({ configured: false, path: null });
  });

  it('joins ProjectPath and ProjectName', () => {
    expect(parseUserLibrary(CONFIGURED)).toEqual({
      configured: true,
      path: join('C:/Users/alans/Documents/Ableton', 'User Library'),
    });
  });

  it('decodes XML entities in paths', () => {
    const cfg = CONFIGURED.replace('C:/Users/alans/Documents/Ableton', 'D:/Música &amp; Más');
    expect(parseUserLibrary(cfg).path).toBe(join('D:/Música & Más', 'User Library'));
  });

  it('treats an empty path as not configured', () => {
    expect(parseUserLibrary(CONFIGURED.replace('C:/Users/alans/Documents/Ableton', ''))).toEqual({
      configured: false,
      path: null,
    });
  });
});

describe('findLivePreferences', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'frequencia-prefs-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('lists Live versions on Windows, newest first, ignoring other folders', async () => {
    for (const name of ['Live 11.3.21', 'Live 12.4.1', 'Live 12.10.0', 'Live Reports']) {
      await mkdir(join(root, 'Ableton', name, 'Preferences'), { recursive: true });
    }
    const found = await findLivePreferences('win32', 'C:/home', root);
    expect(found.map((p) => p.version)).toEqual(['12.10.0', '12.4.1', '11.3.21']);
    expect(found[0]?.dir).toBe(join(root, 'Ableton', 'Live 12.10.0', 'Preferences'));
  });

  it('uses ~/Library/Preferences/Ableton on macOS', async () => {
    await mkdir(join(root, 'Library', 'Preferences', 'Ableton', 'Live 12.4.1'), {
      recursive: true,
    });
    const found = await findLivePreferences('darwin', root, undefined);
    expect(found).toEqual([
      { version: '12.4.1', dir: join(root, 'Library', 'Preferences', 'Ableton', 'Live 12.4.1') },
    ]);
  });

  it('returns nothing when Live was never opened or on other platforms', async () => {
    await expect(findLivePreferences('win32', root, join(root, 'nope'))).resolves.toEqual([]);
    await expect(findLivePreferences('linux', root, undefined)).resolves.toEqual([]);
  });

  it('reads Library.cfg from a preferences folder (missing file = not configured)', async () => {
    const dir = join(root, 'prefs');
    await mkdir(dir);
    const prefs = { version: '12.4.1', dir };
    await expect(readUserLibraryFromPreferences(prefs)).resolves.toEqual({
      configured: false,
      path: null,
    });
    await writeFile(join(dir, 'Library.cfg'), CONFIGURED);
    await expect(readUserLibraryFromPreferences(prefs)).resolves.toMatchObject({
      configured: true,
    });
  });
});

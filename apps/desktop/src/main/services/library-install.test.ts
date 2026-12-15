import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { installScript } from './library';

const repo = resolve(__dirname, '../../../../..');
const sources = {
  sourceDir: join(repo, 'remote-script', 'FrequencIA'),
  schemasDir: join(repo, 'protocol', 'schemas', 'commands'),
};

describe('installScript', () => {
  let library = '';
  afterEach(async () => {
    if (library) await rm(library, { recursive: true, force: true });
  });

  it('also installs the Max for Live probe when its .amxd is available', async () => {
    library = await mkdtemp(join(tmpdir(), 'frequencia-lib-'));
    const amxdPath = join(repo, 'm4l', 'probe', 'FrequencIA Probe.amxd');
    const installed = await installScript(library, { ...sources, amxdPath });
    expect(installed.probePath).toBe(
      join(library, 'Presets', 'Audio Effects', 'Max Audio Effect', 'FrequencIA Probe.amxd'),
    );
    expect(existsSync(installed.probePath ?? '')).toBe(true);
  });

  it('keeps installing the Remote Script alone when no probe is shipped', async () => {
    library = await mkdtemp(join(tmpdir(), 'frequencia-lib-'));
    const installed = await installScript(library, {
      ...sources,
      amxdPath: join(library, 'missing.amxd'),
    });
    expect(existsSync(join(installed.scriptDir, '__init__.py'))).toBe(true);
    expect(installed.probePath).toBeNull();
  });
});

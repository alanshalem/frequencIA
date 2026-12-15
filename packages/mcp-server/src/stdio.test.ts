import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { defaultReportsDir, defaultSamplesDatabase } from './stdio.js';

describe('defaultReportsDir', () => {
  it('lives next to the samples database, in the app user data folder', () => {
    const env = { FREQUENCIA_USER_DATA: join('data', 'frequencIA') };
    expect(defaultReportsDir(env)).toBe(join('data', 'frequencIA', 'reports'));
    expect(defaultSamplesDatabase(env)).toBe(join('data', 'frequencIA', 'samples.db'));
  });

  it('falls back to the platform app data folder, same as the samples database', () => {
    expect(defaultReportsDir({})).toMatch(/frequencIA[\\/]reports$/);
  });
});

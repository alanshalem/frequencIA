import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_SETTINGS } from '../../shared/ipc';
import { KeyStorageUnavailableError, SettingsStore, type Cipher } from './settings-store';

const reversing: Cipher = {
  available: () => true,
  encrypt: (plain) => `enc:${Buffer.from(plain).toString('base64')}`,
  decrypt: (encrypted) => Buffer.from(encrypted.slice(4), 'base64').toString(),
};

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'frequencia-settings-'));
  file = join(dir, 'settings.json');
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('SettingsStore', () => {
  it('starts from the defaults and persists updates', () => {
    const store = new SettingsStore(file, reversing);
    expect(store.settings).toEqual(DEFAULT_SETTINGS);
    store.update({ provider: 'groq', modelId: 'openai/gpt-oss-120b' });
    expect(new SettingsStore(file, reversing).settings).toMatchObject({
      provider: 'groq',
      modelId: 'openai/gpt-oss-120b',
    });
  });

  it('has no role configured by default, persists one, and loads old files without roles', () => {
    const store = new SettingsStore(file, reversing);
    expect(store.settings.roles).toEqual({ planner: null, executor: null, compactor: null });
    const executor = { provider: 'groq' as const, modelId: 'openai/gpt-oss-120b', effort: null };
    store.update({ roles: { ...store.settings.roles, executor } });
    expect(new SettingsStore(file, reversing).settings.roles.executor).toEqual(executor);
    writeFileSync(file, JSON.stringify({ settings: { provider: 'groq' }, apiKeys: {} }));
    expect(new SettingsStore(file, reversing).settings.roles).toEqual(DEFAULT_SETTINGS.roles);
  });

  it('rejects invalid updates without changing anything', () => {
    const store = new SettingsStore(file, reversing);
    expect(() => store.update({ ollamaContext: 10 })).toThrow();
    expect(store.settings.ollamaContext).toBe(DEFAULT_SETTINGS.ollamaContext);
  });

  it('stores API keys only encrypted and reports just whether they exist', () => {
    const store = new SettingsStore(file, reversing);
    const status = store.setApiKey('anthropic', 'sk-ant-secret-123');
    expect(status).toEqual({ anthropic: true, openai: false, google: false, groq: false });
    expect(readFileSync(file, 'utf8')).not.toContain('sk-ant-secret-123');
    expect(new SettingsStore(file, reversing).apiKey('anthropic')).toBe('sk-ant-secret-123');
  });

  it('clears a key', () => {
    const store = new SettingsStore(file, reversing);
    store.setApiKey('groq', 'gsk-0123456789');
    expect(store.clearApiKey('groq').groq).toBe(false);
    expect(store.apiKey('groq')).toBeUndefined();
  });

  it('refuses to store keys when the OS cannot encrypt (never plain text)', () => {
    const store = new SettingsStore(file, { ...reversing, available: () => false });
    expect(() => store.setApiKey('openai', 'sk-proj-0123456789')).toThrow(
      KeyStorageUnavailableError,
    );
    expect(store.canStoreKeys).toBe(false);
  });

  it('recovers from a corrupt or older settings file', () => {
    writeFileSync(file, '{not json');
    expect(new SettingsStore(file, reversing).settings).toEqual(DEFAULT_SETTINGS);
    writeFileSync(
      file,
      JSON.stringify({ settings: { provider: 'groq', removedField: 1 }, apiKeys: { evil: 'x' } }),
    );
    const store = new SettingsStore(file, reversing);
    expect(store.settings.provider).toBe('groq');
    expect(store.keyStatus()).toEqual({
      anthropic: false,
      openai: false,
      google: false,
      groq: false,
    });
  });
});

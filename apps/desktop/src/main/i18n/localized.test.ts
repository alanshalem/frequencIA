import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FakeAbletonGateway } from '@frequencia/core/testing';
import { describe, expect, it } from 'vitest';

import { DEFAULT_SETTINGS } from '../../shared/ipc';
import { ConversationBusyError } from '../services/chat';
import { listModels, MissingApiKeyError, resolveModel } from '../services/models';
import { QuickLoopService } from '../services/quick-loop';
import { KeyStorageUnavailableError, SettingsStore } from '../services/settings-store';
import { createMainTranslate } from './index';

describe('createMainTranslate', () => {
  it('returns Spanish wording unchanged', () => {
    expect(createMainTranslate('es')('dialog.chooseUserLibrary')).toBe(
      'Elegí la User Library de Ableton',
    );
    expect(createMainTranslate('es')('dialog.chooseSamplesFolder')).toBe(
      'Elegí una carpeta de samples',
    );
  });

  it('returns English and fills params', () => {
    const t = createMainTranslate('en');
    expect(t('dialog.chooseUserLibrary')).toBe("Choose Ableton's User Library");
    expect(t('ipc.invalidData', { detail: 'x' })).toBe('Invalid data: x');
  });
});

describe('main services in English', () => {
  it('localizes the key storage error', () => {
    expect(new KeyStorageUnavailableError('en').message).toMatch(/does not offer encryption/);
    expect(new KeyStorageUnavailableError().message).toMatch(/no ofrece cifrado/);
    const dir = mkdtempSync(join(tmpdir(), 'frequencia-i18n-'));
    try {
      const store = new SettingsStore(
        join(dir, 's.json'),
        { available: () => false, encrypt: (p) => p, decrypt: (p) => p },
        () => 'en',
      );
      expect(() => store.setApiKey('openai', 'k')).toThrow(/does not offer encryption/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('localizes Ollama list errors', async () => {
    const down = await listModels(
      'ollama',
      DEFAULT_SETTINGS,
      () => Promise.reject(new Error('x')),
      'en',
    );
    expect(down.error).toContain('Ollama is not running');
    const none = await listModels('ollama', DEFAULT_SETTINGS, () => Promise.resolve([]), 'en');
    expect(none.error).toContain('no installed models');
  });

  it('localizes the missing API key error', () => {
    const settings = { ...DEFAULT_SETTINGS, provider: 'anthropic' as const };
    expect(() => resolveModel(settings, () => undefined, 'en')).toThrow(MissingApiKeyError);
    expect(() => resolveModel(settings, () => undefined, 'en')).toThrow(/Missing the .* API key/);
  });

  it('localizes the busy conversation error', () => {
    expect(new ConversationBusyError('en').message).toMatch(/already responding/);
    expect(new ConversationBusyError().message).toMatch(/ya está respondiendo/);
  });

  it('localizes the empty library error', async () => {
    const service = new QuickLoopService({
      gateway: () => Promise.resolve(new FakeAbletonGateway()),
      samples: () => [],
      capabilities: () => [],
      onSetChanged: () => undefined,
      language: () => 'en',
    });
    await expect(
      service.generate({
        tempo: 120,
        bars: 4,
        categories: ['drums'] as never,
        drums: 'auto',
        replaceLast: false,
      }),
    ).rejects.toThrow(/library is empty/);
  });
});

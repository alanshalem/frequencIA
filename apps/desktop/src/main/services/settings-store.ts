import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import { z } from 'zod';

import {
  CLOUD_PROVIDERS,
  DEFAULT_SETTINGS,
  settingsSchema,
  type CloudProvider,
  type KeyStatus,
  type Settings,
} from '../../shared/ipc';
import type { Language } from '../../shared/locale';
import { createMainTranslate } from '../i18n';

/** Cifrado del sistema operativo (safeStorage de Electron). Inyectable para tests. */
export interface Cipher {
  available(): boolean;
  encrypt(plain: string): string;
  decrypt(encrypted: string): string;
}

const fileSchema = z.object({
  settings: z.unknown(),
  apiKeys: z.record(z.string(), z.string()).default({}),
});

export class KeyStorageUnavailableError extends Error {
  constructor(language: Language = 'es') {
    super(createMainTranslate(language)('settings.keyStorageUnavailable'));
  }
}

/**
 * Ajustes en un JSON dentro de userData. Las API keys se guardan solo cifradas; nunca se
 * devuelven al renderer ni se loguean (el renderer solo ve si hay o no key por provider).
 */
export class SettingsStore {
  readonly #file: string;
  readonly #cipher: Cipher;
  readonly #language: () => Language;
  #settings: Settings;
  #apiKeys: Partial<Record<CloudProvider, string>>;

  constructor(file: string, cipher: Cipher, language: () => Language = () => 'es') {
    this.#file = file;
    this.#language = language;
    this.#cipher = cipher;
    const loaded = this.#load();
    this.#settings = loaded.settings;
    this.#apiKeys = loaded.apiKeys;
  }

  get settings(): Settings {
    return { ...this.#settings };
  }

  get canStoreKeys(): boolean {
    return this.#cipher.available();
  }

  update(patch: Partial<Settings>): Settings {
    this.#settings = settingsSchema.parse({ ...this.#settings, ...patch });
    this.#save();
    return this.settings;
  }

  keyStatus(): KeyStatus {
    return Object.fromEntries(
      CLOUD_PROVIDERS.map((provider) => [provider, this.#apiKeys[provider] !== undefined]),
    ) as KeyStatus;
  }

  setApiKey(provider: CloudProvider, key: string): KeyStatus {
    if (!this.#cipher.available()) throw new KeyStorageUnavailableError(this.#language());
    this.#apiKeys[provider] = this.#cipher.encrypt(key);
    this.#save();
    return this.keyStatus();
  }

  clearApiKey(provider: CloudProvider): KeyStatus {
    this.#apiKeys = Object.fromEntries(
      Object.entries(this.#apiKeys).filter(([name]) => name !== provider),
    );
    this.#save();
    return this.keyStatus();
  }

  /** Solo para crear el modelo en main. */
  apiKey(provider: CloudProvider): string | undefined {
    const encrypted = this.#apiKeys[provider];
    return encrypted === undefined ? undefined : this.#cipher.decrypt(encrypted);
  }

  #load(): { settings: Settings; apiKeys: Partial<Record<CloudProvider, string>> } {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(this.#file, 'utf8'));
    } catch {
      return { settings: { ...DEFAULT_SETTINGS }, apiKeys: {} };
    }
    const file = fileSchema.safeParse(raw);
    if (!file.success) return { settings: { ...DEFAULT_SETTINGS }, apiKeys: {} };
    // Ajustes de una versión vieja o con un campo inválido: se completan con los defaults.
    const merged = settingsSchema.safeParse({
      ...DEFAULT_SETTINGS,
      ...(file.data.settings as object),
    });
    const apiKeys = Object.fromEntries(
      Object.entries(file.data.apiKeys).filter(([name]) =>
        (CLOUD_PROVIDERS as readonly string[]).includes(name),
      ),
    );
    return { settings: merged.success ? merged.data : { ...DEFAULT_SETTINGS }, apiKeys };
  }

  #save(): void {
    mkdirSync(dirname(this.#file), { recursive: true });
    const temp = `${this.#file}.tmp`;
    const data = { settings: this.#settings, apiKeys: this.#apiKeys };
    writeFileSync(temp, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
    renameSync(temp, this.#file);
  }
}

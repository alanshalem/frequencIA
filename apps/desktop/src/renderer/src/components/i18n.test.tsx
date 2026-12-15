// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Settings } from '../../../shared/ipc';
import { App } from '../App';
import { I18nProvider, type Language } from '../i18n';
import { useApp } from '../state/store';
import { Onboarding } from './Onboarding';
import { SettingsDialog } from './SettingsDialog';

// Los defaults reales viven en shared/ipc (con zod); el renderer solo importa tipos de ahí.
const DEFAULT_SETTINGS: Settings = {
  provider: 'ollama',
  modelId: 'gpt-oss:20b',
  effort: 'low',
  ollamaUrl: 'http://localhost:11434',
  ollamaContext: 16_384,
  roles: { planner: null, executor: null, compactor: null },
  planFirst: false,
  userLibrary: null,
  onboardingDone: false,
  language: 'auto',
};

const MODELS = {
  provider: 'ollama',
  models: [{ modelId: 'gpt-oss:20b', label: 'GPT OSS', reasoning: ['low'], pricePerMTok: null }],
  error: null,
};

const OFFLINE = { connected: false, hello: null, session: null, error: null };

/** window.frequencia falso: responde lo justo para montar las vistas. */
function stubApi(settings: Settings = DEFAULT_SETTINGS) {
  const invoke = vi.fn((channel: string, input?: Partial<Settings>) => {
    const values: Record<string, unknown> = {
      'app:bootstrap': {
        settings,
        keys: { anthropic: false, openai: false, google: false, groq: false },
        canStoreKeys: true,
      },
      'chat:list': [],
      'library:state': { folders: [], total: 0, indexing: null, lastResult: null },
      'library:detect': {
        userLibrary: null,
        configuredInLive: false,
        liveVersion: null,
        scriptInstalled: false,
      },
      'models:list': MODELS,
      'mcp:setup': { claudeCode: 'claude mcp add frequencia', json: '{}' },
      'settings:update': { ...settings, ...input },
    };
    return Promise.resolve({ ok: true, value: values[channel] ?? null });
  });
  vi.stubGlobal('frequencia', {
    invoke,
    onChatEvent: () => () => undefined,
    onLiveStatus: () => () => undefined,
    onLibraryState: () => () => undefined,
  });
  return invoke;
}

function setStore(settings: Settings): void {
  useApp.setState({ settings, ready: true, live: OFFLINE });
}

beforeEach(() => {
  setStore(DEFAULT_SETTINGS);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const inLanguage = (language: Language, ui: React.ReactNode) =>
  render(<I18nProvider language={language}>{ui}</I18nProvider>);

describe('Onboarding in both languages', () => {
  it('renders in Spanish', async () => {
    stubApi();
    inLanguage('es', <Onboarding />);
    expect(screen.getByRole('heading', { name: 'Conectemos con tu Live' })).toBeTruthy();
    expect(screen.getByText('Son cinco pasos. Después vas directo al chat.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Probar conexión' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Empezar sin conexión' })).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Volver a detectar' })).toBeTruthy();
  });

  it('renders in English', async () => {
    stubApi();
    inLanguage('en', <Onboarding />);
    expect(screen.getByRole('heading', { name: 'Let’s connect to your Live' })).toBeTruthy();
    expect(screen.getByText('Five steps. Then you go straight to the chat.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Test connection' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Start without a connection' })).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Detect again' })).toBeTruthy();
    expect(screen.queryByText('Conectemos con tu Live')).toBeNull();
  });
});

describe('SettingsDialog in both languages', () => {
  it('renders in Spanish with the language selector on automatic', async () => {
    stubApi();
    inLanguage('es', <SettingsDialog onClose={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Ajustes' })).toBeTruthy();
    const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Idioma' });
    expect(select.value).toBe('auto');
    expect(screen.getByRole('option', { name: 'Automático' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Español' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'English' })).toBeTruthy();
    expect(await screen.findByText('Usar desde Claude Code')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cerrar' })).toBeTruthy();
  });

  it('renders in English with the language selector on automatic', async () => {
    stubApi();
    inLanguage('en', <SettingsDialog onClose={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeTruthy();
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Language' }).value).toBe(
      'auto',
    );
    expect(screen.getByRole('option', { name: 'Automatic' })).toBeTruthy();
    expect(await screen.findByText('Use from Claude Code')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
  });

  it('persists the chosen language through settings:update', async () => {
    const invoke = stubApi();
    inLanguage('en', <SettingsDialog onClose={vi.fn()} />);
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Language' }), 'es');
    expect(invoke).toHaveBeenCalledWith('settings:update', { language: 'es' });
    expect(useApp.getState().settings?.language).toBe('es');
  });
});

describe('App language resolution', () => {
  const systemIs = (...languages: string[]) =>
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(languages);

  it('follows the system language by default (es-AR → Spanish)', async () => {
    systemIs('es-AR');
    stubApi();
    useApp.setState({ settings: null, ready: false });
    render(<App />);
    expect(await screen.findByText('Conectemos con tu Live')).toBeTruthy();
    expect(document.documentElement.lang).toBe('es');
  });

  it('uses English for any other system language (fr-FR → English)', async () => {
    systemIs('fr-FR');
    stubApi();
    useApp.setState({ settings: null, ready: false });
    render(<App />);
    expect(await screen.findByText('Let’s connect to your Live')).toBeTruthy();
    expect(document.documentElement.lang).toBe('en');
  });

  it('lets the saved language win over the system language', async () => {
    systemIs('es-AR');
    stubApi({ ...DEFAULT_SETTINGS, language: 'en' });
    useApp.setState({ settings: null, ready: false });
    render(<App />);
    expect(await screen.findByText('Let’s connect to your Live')).toBeTruthy();
  });
});

import { useEffect, useState } from 'react';

import { PROVIDER_IDS } from '../../../shared/constants';
import type {
  CloudProvider,
  Effort,
  ModelList,
  ModelOption,
  ModelTestResult,
  ProviderId,
} from '../../../shared/ipc';
import { call } from '../api';
import { useT, type MessageKey, type Translate } from '../i18n';
import { useApp } from '../state/store';
import { Led } from './Led';
import { RoleModels } from './RoleModels';

const PROVIDER_LABELS: Record<ProviderId, string> = {
  ollama: 'Ollama (local)',
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  google: 'Google',
  groq: 'Groq',
};

const KEY_PAGES: Record<CloudProvider, string> = {
  anthropic: 'https://platform.claude.com/settings/workspaces/default/keys',
  openai: 'https://platform.openai.com/api-keys',
  google: 'https://aistudio.google.com/api-keys',
  groq: 'https://console.groq.com/keys',
};

const EFFORT_LABELS: Record<Effort, MessageKey> = {
  low: 'model.effortLow',
  medium: 'model.effortMedium',
  high: 'model.effortHigh',
};

function priceText(model: ModelOption | undefined, t: Translate): string {
  if (model?.pricePerMTok == null) return t('model.priceUnverified');
  const { input, output } = model.pricePerMTok;
  if (input === 0 && output === 0) return t('model.priceFree');
  const usd = new Intl.NumberFormat(t.locale, {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 2,
  });
  return t('model.price', { input: usd.format(input), output: usd.format(output) });
}

const field =
  'rounded-[3px] border border-line bg-graphite px-2 py-1.5 focus:border-amber focus:outline-none';

/** Proveedor, modelo, razonamiento, API key y prueba de tool calling. */
export function ModelSettings() {
  const t = useT();
  const settings = useApp((state) => state.settings);
  const keys = useApp((state) => state.keys);
  const canStoreKeys = useApp((state) => state.canStoreKeys);
  const updateSettings = useApp((state) => state.updateSettings);
  const setKeys = useApp((state) => state.setKeys);
  const showNotice = useApp((state) => state.showNotice);
  const [loaded, setList] = useState<ModelList | null>(null);
  const [keyDraft, setKeyDraft] = useState('');
  const [test, setTest] = useState<ModelTestResult | 'running' | null>(null);

  const provider = settings?.provider ?? 'ollama';
  const ollamaUrl = settings?.ollamaUrl;
  useEffect(() => {
    let active = true;
    call('models:list', { provider })
      .then((result) => {
        if (active) setList(result);
      })
      .catch((error: unknown) => {
        showNotice((error as Error).message);
      });
    return () => {
      active = false;
    };
  }, [provider, ollamaUrl, showNotice]);

  if (settings === null) return null;
  // Mientras llega la lista del proveedor nuevo, no se muestra la del anterior.
  const list = loaded?.provider === provider ? loaded : null;
  const model = list?.models.find((option) => option.modelId === settings.modelId);
  const cloud = provider === 'ollama' ? null : provider;

  const changeProvider = async (next: ProviderId): Promise<void> => {
    const options = await call('models:list', { provider: next });
    const first = options.models[0];
    await updateSettings({
      provider: next,
      modelId: first?.modelId ?? settings.modelId,
      effort: first?.reasoning.includes('low') === true ? 'low' : null,
    });
    setTest(null);
  };

  const saveKey = async (): Promise<void> => {
    if (cloud === null) return;
    try {
      setKeys(await call('settings:set-api-key', { provider: cloud, key: keyDraft }));
      setKeyDraft('');
    } catch (error) {
      showNotice((error as Error).message);
    }
  };

  const runTest = async (): Promise<void> => {
    setTest('running');
    try {
      setTest(await call('models:test'));
    } catch (error) {
      setTest({ ok: false, ms: 0, detail: (error as Error).message });
    }
  };

  return (
    <div className="grid gap-5">
      <fieldset>
        <legend className="mb-2 font-condensed font-semibold">{t('model.provider')}</legend>
        <div role="radiogroup" className="flex flex-wrap gap-1.5">
          {PROVIDER_IDS.map((id) => (
            <label
              key={id}
              className={`cursor-pointer rounded-[3px] border px-3 py-1 text-sm ${id === provider ? 'border-amber bg-amber/10' : 'border-line hover:bg-raised'}`}
            >
              <input
                type="radio"
                name="provider"
                value={id}
                checked={id === provider}
                onChange={() => void changeProvider(id)}
                className="sr-only"
              />
              {PROVIDER_LABELS[id]}
            </label>
          ))}
        </div>
      </fieldset>

      {provider === 'ollama' && (
        <div className="grid grid-cols-[1fr_9rem] gap-3">
          <label className="grid gap-1 text-sm">
            <span className="text-muted">{t('model.ollamaUrl')}</span>
            <input
              defaultValue={settings.ollamaUrl}
              onBlur={(event) => void updateSettings({ ollamaUrl: event.target.value.trim() })}
              className={field}
            />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="text-muted">{t('model.ollamaContext')}</span>
            <input
              type="number"
              min={4096}
              step={4096}
              defaultValue={settings.ollamaContext}
              onBlur={(event) => void updateSettings({ ollamaContext: Number(event.target.value) })}
              className={`${field} tabular`}
            />
          </label>
          <p className="col-span-2 text-xs text-muted">{t('model.ollamaContextHint')}</p>
        </div>
      )}

      {list?.error != null && (
        <p role="alert" className="flex items-center gap-2 text-sm text-led-error">
          <Led state="error" label={t('model.errorLed')} /> {list.error}
        </p>
      )}

      <div className="grid grid-cols-[1fr_10rem] gap-3">
        <label className="grid gap-1 text-sm">
          <span className="text-muted">{t('model.model')}</span>
          <select
            value={settings.modelId}
            disabled={list === null || list.models.length === 0}
            onChange={(event) => {
              const next = list?.models.find((option) => option.modelId === event.target.value);
              void updateSettings({
                modelId: event.target.value,
                effort:
                  next?.reasoning.includes(settings.effort ?? 'low') === true
                    ? settings.effort
                    : null,
              });
              setTest(null);
            }}
            className={field}
          >
            {model === undefined && <option value={settings.modelId}>{settings.modelId}</option>}
            {list?.models.map((option) => (
              <option key={option.modelId} value={option.modelId}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          <span className="text-muted">{t('model.reasoning')}</span>
          <select
            value={settings.effort ?? ''}
            disabled={model === undefined || model.reasoning.length === 0}
            onChange={(event) =>
              void updateSettings({
                effort: event.target.value === '' ? null : (event.target.value as Effort),
              })
            }
            className={field}
          >
            <option value="">{t('model.default')}</option>
            {model?.reasoning.map((effort) => (
              <option key={effort} value={effort}>
                {t(EFFORT_LABELS[effort])}
              </option>
            ))}
          </select>
        </label>
        <p className="col-span-2 text-xs text-muted">{priceText(model, t)}</p>
      </div>

      {cloud !== null && (
        <div className="grid gap-1 text-sm">
          <label htmlFor="api-key" className="flex items-center gap-2 text-muted">
            {t('model.apiKeyOf', { provider: PROVIDER_LABELS[cloud] })}
            <Led
              state={keys[cloud] ? 'ok' : 'off'}
              label={keys[cloud] ? t('model.keySavedLed') : t('model.keyMissingLed')}
            />
            <span>{keys[cloud] ? t('model.keySavedText') : t('model.keyMissingText')}</span>
          </label>
          <div className="flex gap-2">
            <input
              id="api-key"
              type="password"
              autoComplete="off"
              value={keyDraft}
              disabled={!canStoreKeys}
              onChange={(event) => {
                setKeyDraft(event.target.value);
              }}
              placeholder={keys[cloud] ? t('model.keyReplace') : t('model.keyPaste')}
              className={`${field} flex-1`}
            />
            <button
              type="button"
              onClick={() => void saveKey()}
              disabled={keyDraft.trim().length < 8}
              className="rounded-[3px] border border-line px-3 hover:bg-raised disabled:opacity-40"
            >
              {t('model.save')}
            </button>
            {keys[cloud] && (
              <button
                type="button"
                onClick={() =>
                  void call('settings:clear-api-key', { provider: cloud }).then(setKeys)
                }
                className="rounded-[3px] px-3 text-muted hover:text-paper"
              >
                {t('model.delete')}
              </button>
            )}
          </div>
          <a
            href={KEY_PAGES[cloud]}
            target="_blank"
            rel="noreferrer"
            className="text-xs text-muted underline hover:text-paper"
          >
            {t('model.getKey')}
          </a>
          {!canStoreKeys && <p className="text-xs text-led-error">{t('model.noEncryption')}</p>}
        </div>
      )}

      <RoleModels
        roles={settings.roles}
        onChange={(roles) => {
          void updateSettings({ roles });
        }}
      />

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => void runTest()}
          disabled={test === 'running'}
          className="rounded-[3px] border border-line px-3 py-1 text-sm hover:bg-raised disabled:opacity-50"
        >
          {test === 'running' ? t('model.testing') : t('model.test')}
        </button>
        {test !== null && test !== 'running' && (
          <p className="flex items-center gap-2 text-sm">
            <Led
              state={test.ok ? 'ok' : 'error'}
              label={test.ok ? t('model.testOkLed') : t('model.testFailLed')}
            />
            <span>{test.detail}</span>
            {test.ok && <span className="tabular text-muted">{(test.ms / 1000).toFixed(1)} s</span>}
          </p>
        )}
      </div>
    </div>
  );
}

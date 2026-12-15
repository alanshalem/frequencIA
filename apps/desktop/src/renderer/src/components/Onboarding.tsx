import { useEffect, useState, type ReactNode } from 'react';

import type { LibraryDetection, LiveStatus } from '../../../shared/ipc';
import { call } from '../api';
import { useT } from '../i18n';
import { useApp } from '../state/store';
import { Led, type LedState } from './Led';
import { ModelSettings } from './ModelSettings';

const button =
  'rounded-[3px] border border-line px-3 py-1 text-sm hover:bg-raised disabled:opacity-50';

interface StepProps {
  number: number;
  title: string;
  state: LedState;
  children: ReactNode;
}

function Step({ number, title, state, children }: StepProps) {
  const t = useT();
  return (
    <li className="grid grid-cols-[1.5rem_1fr] gap-x-3 border-t border-line py-5">
      <span className="tabular pt-0.5 font-condensed text-lg text-muted">{number}</span>
      <div className="grid gap-2">
        <h2 className="flex items-center gap-2 font-condensed text-lg font-semibold">
          <Led
            state={state}
            label={state === 'ok' ? t('onboarding.stepReady') : t('onboarding.stepPending')}
          />
          {title}
        </h2>
        {children}
      </div>
    </li>
  );
}

/** Configuración inicial: User Library, Remote Script, Control Surface, conexión y modelo. */
export function Onboarding() {
  const t = useT();
  const updateSettings = useApp((state) => state.updateSettings);
  const settings = useApp((state) => state.settings);
  const keys = useApp((state) => state.keys);
  const showNotice = useApp((state) => state.showNotice);
  const [detection, setDetection] = useState<LibraryDetection | null>(null);
  const [library, setLibrary] = useState<string | null>(null);
  const [installedAt, setInstalledAt] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  const [connection, setConnection] = useState<LiveStatus | 'testing' | null>(null);

  const detect = async (): Promise<void> => {
    const result = await call('library:detect');
    setDetection(result);
    setLibrary(result.userLibrary);
  };

  useEffect(() => {
    call('library:detect')
      .then((result) => {
        setDetection(result);
        setLibrary(result.userLibrary);
      })
      .catch((error: unknown) => {
        showNotice((error as Error).message);
      });
  }, [showNotice]);

  const choose = async (): Promise<void> => {
    const folder = await call('library:choose');
    if (folder !== null) setLibrary(folder);
  };

  const install = async (): Promise<void> => {
    if (library === null) return;
    setInstalling(true);
    try {
      setInstalledAt((await call('script:install', { userLibrary: library })).scriptDir);
    } catch (error) {
      showNotice((error as Error).message);
    } finally {
      setInstalling(false);
    }
  };

  const testConnection = async (): Promise<void> => {
    setConnection('testing');
    setConnection(await call('live:connect'));
  };

  const provider = settings?.provider ?? 'ollama';
  const modelReady = provider === 'ollama' || keys[provider];
  const scriptReady = installedAt !== null || detection?.scriptInstalled === true;
  const connected = connection !== null && connection !== 'testing' && connection.connected;

  return (
    <main className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[42rem] px-6 py-10">
        <p className="font-condensed text-2xl font-semibold">frequencIA</p>
        <h1 className="mt-6 font-condensed text-4xl leading-tight font-semibold">
          {t('onboarding.title')}
        </h1>
        <p className="mt-2 text-muted">{t('onboarding.subtitle')}</p>

        <ol className="mt-8">
          <Step
            number={1}
            title={t('onboarding.step1')}
            state={library !== null && detection?.configuredInLive === true ? 'ok' : 'off'}
          >
            {detection === null && (
              <p className="text-sm text-muted">{t('onboarding.searching')}</p>
            )}
            {detection !== null && detection.configuredInLive && library !== null && (
              <p className="text-sm">
                {t('onboarding.liveUses', { version: detection.liveVersion ?? '' })}{' '}
                <code className="font-mono text-xs">{library}</code>
              </p>
            )}
            {detection !== null && !detection.configuredInLive && (
              <div className="grid gap-2 text-sm">
                <p>{t('onboarding.notConfigured')}</p>
                {library !== null && (
                  <p className="text-muted">
                    {t('onboarding.chosenFolder')}{' '}
                    <code className="font-mono text-xs">{library}</code>
                  </p>
                )}
                <div className="flex gap-2">
                  <button type="button" className={button} onClick={() => void detect()}>
                    {t('onboarding.detectAgain')}
                  </button>
                  <button type="button" className={button} onClick={() => void choose()}>
                    {t('onboarding.chooseFolder')}
                  </button>
                </div>
              </div>
            )}
          </Step>

          <Step number={2} title={t('onboarding.step2')} state={scriptReady ? 'ok' : 'off'}>
            <p className="text-sm text-muted">{t('onboarding.step2Body')}</p>
            <div className="flex items-center gap-3">
              <button
                type="button"
                className={button}
                disabled={library === null || installing}
                onClick={() => void install()}
              >
                {installing
                  ? t('onboarding.installing')
                  : scriptReady
                    ? t('onboarding.reinstall')
                    : t('onboarding.install')}
              </button>
              {installedAt !== null && (
                <code className="font-mono text-xs text-muted">{installedAt}</code>
              )}
            </div>
          </Step>

          <Step number={3} title={t('onboarding.step3')} state={connected ? 'ok' : 'off'}>
            <p className="text-sm">{t('onboarding.step3Body')}</p>
            {/* Esquema de la fila de Settings → Link, Tempo & MIDI (no es una captura). */}
            <figure
              aria-label={t('onboarding.surfaceFigure')}
              className="mt-1 rounded-[3px] border border-line bg-graphite p-3 text-xs"
            >
              <div className="grid grid-cols-[1.4rem_1fr_1fr_1fr] gap-x-2 gap-y-1">
                <span />
                <span className="text-muted">Control Surface</span>
                <span className="text-muted">Input</span>
                <span className="text-muted">Output</span>
                <span className="tabular text-muted">1</span>
                {['FrequencIA', 'None', 'None'].map((value, i) => (
                  <span
                    key={value + String(i)}
                    className={`rounded-[2px] border px-1.5 py-0.5 ${i === 0 ? 'border-amber text-paper' : 'border-line text-muted'}`}
                  >
                    {value} ▾
                  </span>
                ))}
              </div>
            </figure>
          </Step>

          <Step number={4} title={t('onboarding.step4')} state={connected ? 'ok' : 'off'}>
            <div className="flex items-center gap-3 text-sm">
              <button
                type="button"
                className={button}
                disabled={connection === 'testing'}
                onClick={() => void testConnection()}
              >
                {connection === 'testing'
                  ? t('onboarding.connecting')
                  : t('onboarding.testConnection')}
              </button>
              {connection !== null && connection !== 'testing' && (
                <span>
                  {connection.connected
                    ? t('onboarding.connected', {
                        live: connection.hello?.liveVersion ?? '',
                        script: connection.hello?.scriptVersion ?? '',
                      })
                    : t('onboarding.noConnection', {
                        error: connection.error ?? t('onboarding.liveNoResponse'),
                      })}
                </span>
              )}
            </div>
          </Step>

          <Step number={5} title={t('onboarding.step5')} state={modelReady ? 'ok' : 'off'}>
            <ModelSettings />
          </Step>
        </ol>

        <div className="mt-4 flex items-center gap-4 border-t border-line pt-6">
          <button
            type="button"
            onClick={() => void updateSettings({ onboardingDone: true })}
            className="rounded-[3px] bg-amber px-5 py-2 font-semibold text-graphite hover:bg-amber-deep"
          >
            {connected ? t('onboarding.start') : t('onboarding.startOffline')}
          </button>
          {!connected && <p className="text-sm text-muted">{t('onboarding.connectLater')}</p>}
        </div>
      </div>
    </main>
  );
}

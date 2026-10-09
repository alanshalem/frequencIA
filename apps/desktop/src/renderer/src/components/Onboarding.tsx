import { useEffect, useState, type ReactNode } from 'react';

import type { LibraryDetection, LiveStatus } from '../../../shared/ipc';
import { call } from '../api';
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
  return (
    <li className="grid grid-cols-[1.5rem_1fr] gap-x-3 border-t border-line py-5">
      <span className="tabular pt-0.5 font-condensed text-lg text-muted">{number}</span>
      <div className="grid gap-2">
        <h2 className="flex items-center gap-2 font-condensed text-lg font-semibold">
          <Led state={state} label={state === 'ok' ? 'Listo' : 'Pendiente'} />
          {title}
        </h2>
        {children}
      </div>
    </li>
  );
}

/** Configuración inicial: User Library, Remote Script, Control Surface, conexión y modelo. */
export function Onboarding() {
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
          Conectemos con tu Live
        </h1>
        <p className="mt-2 text-muted">Son cinco pasos. Después vas directo al chat.</p>

        <ol className="mt-8">
          <Step
            number={1}
            title="Ubicá tu User Library"
            state={library !== null && detection?.configuredInLive === true ? 'ok' : 'off'}
          >
            {detection === null && (
              <p className="text-sm text-muted">Buscando la configuración de Live…</p>
            )}
            {detection !== null && detection.configuredInLive && library !== null && (
              <p className="text-sm">
                Live {detection.liveVersion} usa{' '}
                <code className="font-mono text-xs">{library}</code>
              </p>
            )}
            {detection !== null && !detection.configuredInLive && (
              <div className="grid gap-2 text-sm">
                <p>
                  Live no tiene una User Library configurada y, sin ella, no carga Remote Scripts.
                  En Live, abrí Settings → Library → Location of User Library, elegí una carpeta y
                  reiniciá Live.
                </p>
                {library !== null && (
                  <p className="text-muted">
                    Carpeta elegida: <code className="font-mono text-xs">{library}</code>
                  </p>
                )}
                <div className="flex gap-2">
                  <button type="button" className={button} onClick={() => void detect()}>
                    Volver a detectar
                  </button>
                  <button type="button" className={button} onClick={() => void choose()}>
                    Elegir carpeta…
                  </button>
                </div>
              </div>
            )}
          </Step>

          <Step number={2} title="Instalá el Remote Script" state={scriptReady ? 'ok' : 'off'}>
            <p className="text-sm text-muted">
              Copia el script de frequencIA a la carpeta Remote Scripts de tu User Library.
            </p>
            <div className="flex items-center gap-3">
              <button
                type="button"
                className={button}
                disabled={library === null || installing}
                onClick={() => void install()}
              >
                {installing ? 'Instalando…' : scriptReady ? 'Reinstalar' : 'Instalar'}
              </button>
              {installedAt !== null && (
                <code className="font-mono text-xs text-muted">{installedAt}</code>
              )}
            </div>
          </Step>

          <Step number={3} title="Activalo en Live" state={connected ? 'ok' : 'off'}>
            <p className="text-sm">
              Reiniciá Live. En Settings → Link, Tempo &amp; MIDI, elegí FrequencIA en la primera
              fila de Control Surface, con Input y Output en None.
            </p>
            {/* Esquema de la fila de Settings → Link, Tempo & MIDI (no es una captura). */}
            <figure
              aria-label="Cómo queda la fila de Control Surface en Live"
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

          <Step number={4} title="Probá la conexión" state={connected ? 'ok' : 'off'}>
            <div className="flex items-center gap-3 text-sm">
              <button
                type="button"
                className={button}
                disabled={connection === 'testing'}
                onClick={() => void testConnection()}
              >
                {connection === 'testing' ? 'Conectando…' : 'Probar conexión'}
              </button>
              {connection !== null && connection !== 'testing' && (
                <span>
                  {connection.connected
                    ? `Conectado a Live ${connection.hello?.liveVersion ?? ''} (script ${connection.hello?.scriptVersion ?? ''})`
                    : `Sin conexión: ${connection.error ?? 'Live no responde'}`}
                </span>
              )}
            </div>
          </Step>

          <Step number={5} title="Elegí el modelo" state={modelReady ? 'ok' : 'off'}>
            <ModelSettings />
          </Step>
        </ol>

        <div className="mt-4 flex items-center gap-4 border-t border-line pt-6">
          <button
            type="button"
            onClick={() => void updateSettings({ onboardingDone: true })}
            className="rounded-[3px] bg-amber px-5 py-2 font-semibold text-graphite hover:bg-amber-deep"
          >
            {connected ? 'Empezar' : 'Empezar sin conexión'}
          </button>
          {!connected && <p className="text-sm text-muted">Podés conectar Live después.</p>}
        </div>
      </div>
    </main>
  );
}

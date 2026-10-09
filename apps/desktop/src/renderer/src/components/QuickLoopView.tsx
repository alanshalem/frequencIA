import { useState } from 'react';

import type { InvokeInput, QuickLoopView as Result } from '../../../shared/ipc';
import { call } from '../api';

type Request = InvokeInput<'quickloop:generate'>;
type Category = Request['categories'][number];

const CATEGORIES: { value: Category; label: string; color: string }[] = [
  { value: 'drums', label: 'Batería', color: '#FF3636' },
  { value: 'bass', label: 'Bajo', color: '#FF8F1F' },
  { value: 'melodic', label: 'Melódico', color: '#FFF034' },
  { value: 'fx', label: 'FX', color: '#8B66F0' },
];
const COLOR = Object.fromEntries(CATEGORIES.map((category) => [category.value, category.color]));
const BARS = [1, 2, 4, 8];
const DRUMS: { value: Request['drums']; label: string }[] = [
  { value: 'auto', label: 'Al azar' },
  { value: 'loop', label: 'Loop' },
  { value: 'kit', label: 'Kit de one-shots' },
];

interface QuickLoopViewProps {
  /** Tempo actual del set: el valor inicial. */
  tempo: number | null;
  connected: boolean;
  librarySize: number;
  onError: (message: string) => void;
}

export function QuickLoopView({ tempo, connected, librarySize, onError }: QuickLoopViewProps) {
  const [bpm, setBpm] = useState(Math.round(tempo ?? 124));
  const [bars, setBars] = useState(4);
  const [categories, setCategories] = useState<Category[]>(['drums', 'bass', 'melodic']);
  const [drums, setDrums] = useState<Request['drums']>('auto');
  const [seedText, setSeedText] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState(false);

  const ready = connected && librarySize > 0 && categories.length > 0 && !busy;

  const run = async (replaceLast: boolean, seed?: number): Promise<void> => {
    setBusy(true);
    try {
      const generated = await call('quickloop:generate', {
        tempo: bpm,
        bars,
        categories,
        drums,
        replaceLast,
        ...(seed === undefined ? {} : { seed }),
      });
      setResult(generated);
      setSeedText(String(generated.seed));
      setPlaying(false);
    } catch (error) {
      onError((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const seed = seedText.trim() === '' ? undefined : Number(seedText);
  const seedValid = seed === undefined || (Number.isInteger(seed) && seed >= 0);

  return (
    <section aria-labelledby="quickloop-title" className="flex min-h-0 flex-col overflow-y-auto">
      <header className="border-b border-line px-6 pt-5 pb-4">
        <h1 id="quickloop-title" className="font-condensed text-2xl font-semibold">
          Quick Loop
        </h1>
        <p className="text-sm text-muted">
          Ideas al azar con samples de tu librería, sin IA. La misma seed da siempre el mismo loop.
        </p>
      </header>

      <div className="grid gap-6 px-6 py-5 md:grid-cols-[22rem_minmax(0,1fr)]">
        <form
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (ready && seedValid) void run(false, seed);
          }}
        >
          <div className="flex gap-4">
            <label className="flex flex-col gap-1 text-sm text-muted">
              Tempo
              <input
                type="number"
                min={40}
                max={300}
                value={bpm}
                onChange={(event) => {
                  setBpm(Number(event.target.value));
                }}
                className="tabular w-24 rounded-[3px] border border-line bg-graphite px-2 py-1 text-paper"
              />
            </label>
            <fieldset className="flex flex-col gap-1 text-sm text-muted">
              <legend className="mb-1">Compases</legend>
              <div className="flex">
                {BARS.map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={bars === value}
                    onClick={() => {
                      setBars(value);
                    }}
                    className={`tabular w-10 border border-line py-1 first:rounded-l-[3px] last:rounded-r-[3px] ${bars === value ? 'bg-raised text-paper' : 'text-muted hover:text-paper'}`}
                  >
                    {value}
                  </button>
                ))}
              </div>
            </fieldset>
          </div>

          <fieldset className="text-sm">
            <legend className="mb-2 text-muted">Partes</legend>
            <div className="flex flex-wrap gap-2">
              {CATEGORIES.map((category) => {
                const active = categories.includes(category.value);
                return (
                  <button
                    key={category.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setCategories(
                        active
                          ? categories.filter((value) => value !== category.value)
                          : [...categories, category.value],
                      );
                    }}
                    style={{ '--clip': category.color } as React.CSSProperties}
                    className={`rounded-[3px] border border-l-4 border-l-[var(--clip)] px-3 py-1 ${active ? 'border-line bg-raised text-paper' : 'border-line text-muted opacity-60 hover:opacity-100'}`}
                  >
                    {category.label}
                  </button>
                );
              })}
            </div>
          </fieldset>

          <fieldset className="text-sm" disabled={!categories.includes('drums')}>
            <legend className="mb-2 text-muted">Batería</legend>
            <div className="flex">
              {DRUMS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={drums === option.value}
                  onClick={() => {
                    setDrums(option.value);
                  }}
                  className={`border border-line px-3 py-1 first:rounded-l-[3px] last:rounded-r-[3px] disabled:opacity-50 ${drums === option.value ? 'bg-raised text-paper' : 'text-muted hover:text-paper'}`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </fieldset>

          <label className="flex flex-col gap-1 text-sm text-muted">
            Seed (vacía = una nueva)
            <input
              inputMode="numeric"
              value={seedText}
              aria-invalid={!seedValid}
              onChange={(event) => {
                setSeedText(event.target.value);
              }}
              className="tabular w-40 rounded-[3px] border border-line bg-graphite px-2 py-1 text-paper aria-[invalid=true]:border-led-error"
            />
          </label>

          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={!ready || !seedValid}
              className="rounded-[3px] bg-amber px-4 py-1.5 font-semibold text-graphite hover:bg-amber-deep disabled:opacity-50"
            >
              {busy ? 'Generando…' : 'Generar'}
            </button>
            <button
              type="button"
              disabled={!ready || result === null}
              onClick={() => void run(true)}
              title="Borra los tracks del último Quick Loop y sortea otro"
              className="rounded-[3px] border border-line px-4 py-1.5 hover:bg-raised disabled:opacity-50"
            >
              Shuffle
            </button>
          </div>
          {!connected && <p className="text-sm text-muted">Conectá Live para generar.</p>}
          {connected && librarySize === 0 && (
            <p className="text-sm text-muted">Agregá una carpeta en Librería para empezar.</p>
          )}
        </form>

        <div aria-live="polite">
          {result === null ? (
            <p className="text-muted">
              Generar crea un track por parte con su clip en la primera escena. Shuffle reemplaza el
              último resultado; Ctrl+Z en Live deshace paso a paso.
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex items-baseline gap-3">
                <span className="text-sm text-muted">Seed</span>
                <span className="tabular font-condensed text-3xl font-semibold">{result.seed}</span>
                <span className="tabular text-sm text-muted">
                  {result.tempo} BPM, {result.bars} {result.bars === 1 ? 'compás' : 'compases'}
                </span>
              </div>
              <ul className="flex flex-col gap-1.5">
                {result.parts.map((part) => (
                  <li
                    key={`${part.trackName}-${part.sample}`}
                    style={
                      {
                        '--clip': COLOR[part.category] ?? 'var(--color-line)',
                      } as React.CSSProperties
                    }
                    className="flex items-center gap-3 rounded-[3px] border border-line border-l-4 border-l-[var(--clip)] bg-[color-mix(in_srgb,var(--clip)_9%,var(--color-panel))] px-3 py-1.5"
                  >
                    <span className="w-24 shrink-0 font-condensed font-semibold">
                      {part.trackName}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{part.sample}</span>
                    <span className="text-xs text-muted">
                      {part.type === 'loop'
                        ? 'loop de audio'
                        : part.type === 'drum-pad'
                          ? 'pad del Drum Rack'
                          : 'Simpler + MIDI'}
                    </span>
                  </li>
                ))}
              </ul>
              {result.missing.length > 0 && (
                <p className="text-sm text-muted">
                  Sin samples que sirvan para: {result.missing.join(', ')}.
                </p>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void call(playing ? 'quickloop:stop' : 'quickloop:play')
                      .then(() => {
                        setPlaying(!playing);
                      })
                      .catch((error: unknown) => {
                        onError((error as Error).message);
                      });
                  }}
                  className="rounded-[3px] border border-line px-4 py-1.5 hover:bg-raised"
                >
                  {playing ? 'Parar' : 'Escuchar en Live'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

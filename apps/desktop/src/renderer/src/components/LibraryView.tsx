import { useEffect, useRef, useState } from 'react';

import type { InvokeInput, LibraryState, SampleView } from '../../../shared/ipc';
import { call } from '../api';
import { Led } from './Led';

type Query = InvokeInput<'library:search'>;

const KINDS: { value: Query['kind']; label: string }[] = [
  { value: undefined, label: 'Todo' },
  { value: 'loop', label: 'Loops' },
  { value: 'one-shot', label: 'One-shots' },
];

const CATEGORIES: { value: NonNullable<Query['category']>; label: string }[] = [
  { value: 'drums', label: 'Batería' },
  { value: 'bass', label: 'Bajo' },
  { value: 'melodic', label: 'Melódico' },
  { value: 'fx', label: 'FX' },
];

const DRUMS: Record<string, string> = {
  kick: 'Kick',
  snare: 'Snare',
  clap: 'Clap',
  hihat: 'Hihat',
  percussion: 'Perc',
};

/** URL del protocolo de la app: main solo sirve archivos indexados, por id. */
const previewUrl = (id: number): string => `frequencia-sample://${String(id)}`;

function seconds(value: number | null): string {
  if (value === null) return '—';
  return value < 10 ? `${value.toFixed(1)} s` : `${String(Math.round(value))} s`;
}

function folderName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`rounded-[3px] border px-2.5 py-0.5 text-sm ${
        active ? 'border-amber bg-amber/15 text-paper' : 'border-line text-muted hover:text-paper'
      }`}
    >
      {children}
    </button>
  );
}

export function LibraryView({ library }: { library: LibraryState | null }) {
  const [query, setQuery] = useState<Query>({});
  const [results, setResults] = useState<SampleView[]>([]);
  const [playing, setPlaying] = useState<number | null>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const total = library?.total ?? 0;

  useEffect(() => {
    const timer = setTimeout(() => {
      void call('library:search', query).then(setResults);
    }, 150);
    return () => {
      clearTimeout(timer);
    };
  }, [query, total]);

  const preview = (id: number): void => {
    const element = audio.current;
    if (element === null) return;
    if (playing === id) {
      element.pause();
      setPlaying(null);
      return;
    }
    element.src = previewUrl(id);
    void element.play();
    setPlaying(id);
  };

  const update = (patch: Partial<Query>): void => {
    setQuery((current) => ({ ...current, ...patch }));
  };

  return (
    <section aria-labelledby="library-title" className="flex min-h-0 flex-col">
      <audio
        ref={audio}
        onEnded={() => {
          setPlaying(null);
        }}
      />
      <header className="border-b border-line px-6 pt-5 pb-4">
        <h1 id="library-title" className="font-condensed text-2xl font-semibold">
          Librería de samples
        </h1>
        <p className="text-sm text-muted">
          Tus carpetas, indexadas en este equipo. El chat y Quick Loop eligen samples de acá.
        </p>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-[16rem_minmax(0,1fr)]">
        <aside aria-label="Carpetas" className="flex min-h-0 flex-col border-r border-line">
          <ul className="min-h-0 flex-1 overflow-y-auto p-2">
            {library?.folders.map((folder) => {
              const indexing = library.indexing?.folder === folder.path;
              return (
                <li
                  key={folder.path}
                  className="group flex items-start gap-2 rounded-[3px] px-2 py-1.5 hover:bg-raised"
                >
                  <Led
                    state={indexing ? 'busy' : folder.indexedAt === null ? 'off' : 'ok'}
                    label={indexing ? 'Indexando' : 'Indexada'}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm" title={folder.path}>
                      {folderName(folder.path)}
                    </span>
                    <span className="tabular block text-xs text-muted">
                      {indexing
                        ? `leyendo… ${String(library.indexing?.scanned ?? 0)}`
                        : `${String(folder.sampleCount)} samples`}
                    </span>
                  </span>
                  <button
                    type="button"
                    aria-label={`Quitar ${folderName(folder.path)}`}
                    onClick={() => void call('library:remove-folder', { path: folder.path })}
                    className="text-xs text-muted opacity-0 group-hover:opacity-100 hover:text-paper focus-visible:opacity-100"
                  >
                    Quitar
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="flex gap-2 border-t border-line p-3">
            <button
              type="button"
              onClick={() => void call('library:add-folder')}
              className="flex-1 rounded-[3px] bg-amber px-3 py-1.5 text-sm font-semibold text-graphite hover:bg-amber-deep"
            >
              Agregar carpeta
            </button>
            <button
              type="button"
              onClick={() => void call('library:reindex')}
              disabled={library === null || library.folders.length === 0}
              className="rounded-[3px] border border-line px-3 py-1.5 text-sm hover:bg-raised disabled:opacity-50"
            >
              Reindexar
            </button>
          </div>
          {library?.lastResult != null && (
            <p className="border-t border-line px-3 py-2 text-xs text-muted">
              {library.lastResult}
            </p>
          )}
        </aside>

        <div className="flex min-h-0 flex-col">
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
            <input
              type="search"
              aria-label="Buscar samples"
              placeholder="Buscar: deep house, kick 808, rhodes…"
              value={query.text ?? ''}
              onChange={(event) => {
                update({ text: event.target.value === '' ? undefined : event.target.value });
              }}
              className="w-64 rounded-[3px] border border-line bg-graphite px-3 py-1 text-sm"
            />
            {KINDS.map((kind) => (
              <Chip
                key={kind.label}
                active={query.kind === kind.value}
                onClick={() => {
                  update({ kind: kind.value });
                }}
              >
                {kind.label}
              </Chip>
            ))}
            <span className="mx-1 h-5 border-l border-line" />
            {CATEGORIES.map((category) => (
              <Chip
                key={category.value}
                active={query.category === category.value}
                onClick={() => {
                  update({
                    category: query.category === category.value ? undefined : category.value,
                  });
                }}
              >
                {category.label}
              </Chip>
            ))}
            <label className="ml-auto flex items-center gap-1.5 text-sm text-muted">
              BPM
              <input
                type="number"
                aria-label="BPM mínimo"
                min={40}
                max={300}
                value={query.bpmMin ?? ''}
                onChange={(event) => {
                  update({
                    bpmMin: event.target.value === '' ? undefined : Number(event.target.value),
                  });
                }}
                className="tabular w-16 rounded-[3px] border border-line bg-graphite px-2 py-0.5"
              />
              –
              <input
                type="number"
                aria-label="BPM máximo"
                min={40}
                max={300}
                value={query.bpmMax ?? ''}
                onChange={(event) => {
                  update({
                    bpmMax: event.target.value === '' ? undefined : Number(event.target.value),
                  });
                }}
                className="tabular w-16 rounded-[3px] border border-line bg-graphite px-2 py-0.5"
              />
            </label>
          </div>

          {total === 0 ? (
            <p className="m-auto max-w-sm text-center text-muted">
              Todavía no hay samples. Agregá una carpeta (por ejemplo, tus packs o la Core Library
              de Ableton) y se indexa en segundo plano.
            </p>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-panel text-left text-xs text-muted">
                  <tr>
                    <th className="w-10 px-3 py-2 font-normal">
                      <span className="sr-only">Escuchar</span>
                    </th>
                    <th className="px-2 py-2 font-normal">Nombre</th>
                    <th className="px-2 py-2 font-normal">Tipo</th>
                    <th className="px-2 py-2 text-right font-normal">BPM</th>
                    <th className="px-2 py-2 font-normal">Tono</th>
                    <th className="px-2 py-2 text-right font-normal">Duración</th>
                    <th className="px-3 py-2 font-normal">Carpeta</th>
                  </tr>
                </thead>
                <tbody>
                  {results.map((sample) => (
                    <tr key={sample.id} className="border-t border-line/60 hover:bg-raised/60">
                      <td className="px-3 py-1">
                        <button
                          type="button"
                          aria-label={`${playing === sample.id ? 'Parar' : 'Escuchar'} ${sample.name}`}
                          onClick={() => {
                            preview(sample.id);
                          }}
                          className={`grid h-6 w-6 place-items-center rounded-[3px] border border-line text-xs hover:bg-raised ${playing === sample.id ? 'text-amber' : 'text-muted'}`}
                        >
                          {playing === sample.id ? '■' : '▶'}
                        </button>
                      </td>
                      <td className="max-w-[18rem] truncate px-2 py-1" title={sample.path}>
                        {sample.name}
                      </td>
                      <td className="px-2 py-1 text-muted">
                        {sample.kind === 'loop' ? 'Loop' : (DRUMS[sample.drum ?? ''] ?? 'One-shot')}
                      </td>
                      <td className="tabular px-2 py-1 text-right">{sample.bpm ?? '—'}</td>
                      <td className="px-2 py-1">{sample.key ?? '—'}</td>
                      <td className="tabular px-2 py-1 text-right text-muted">
                        {seconds(sample.durationSec)}
                      </td>
                      <td className="max-w-[14rem] truncate px-3 py-1 text-muted">
                        {sample.tags.join(' / ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {results.length === 0 && (
                <p className="p-6 text-center text-muted">Nada coincide con la búsqueda.</p>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

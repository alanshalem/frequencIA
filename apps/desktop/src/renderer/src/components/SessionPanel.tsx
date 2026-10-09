import type { LiveStatus } from '../../../shared/ipc';
import { Led } from './Led';

interface SessionPanelProps {
  live: LiveStatus;
  onRetry: () => void;
  onUndo: () => void;
}

const TYPE_LABEL = { midi: 'MIDI', audio: 'Audio', group: 'Grupo' } as const;

/** Estado del set de Live: conexión, tempo, compás y tracks con sus colores reales. */
export function SessionPanel({ live, onRetry, onUndo }: SessionPanelProps) {
  if (!live.connected || live.session === null) {
    return (
      <aside aria-label="Estado de Live" className="flex flex-col gap-3 p-4">
        <p className="flex items-center gap-2 font-condensed font-semibold">
          <Led state="error" label="Sin conexión" />
          Live no está conectado
        </p>
        <p className="text-sm text-muted">
          Abrí Live y elegí FrequencIA en Settings → Link, Tempo &amp; MIDI → Control Surface.
        </p>
        {live.error !== null && <p className="text-xs break-words text-muted/80">{live.error}</p>}
        <button
          type="button"
          onClick={onRetry}
          className="self-start rounded-[3px] border border-line px-3 py-1 text-sm hover:bg-raised"
        >
          Reintentar
        </button>
      </aside>
    );
  }

  const { session, hello } = live;
  const selected = session.selectedTrack;
  return (
    <aside aria-label="Estado de Live" className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 px-4 pt-4 text-sm text-muted">
        <Led state="ok" label="Conectado" />
        <span>Live {hello?.liveVersion}</span>
      </div>

      <div className="flex items-baseline gap-2 px-4 pt-3 pb-4">
        <span className="tabular font-condensed text-5xl leading-none font-semibold">
          {Number.isInteger(session.tempo) ? session.tempo : session.tempo.toFixed(2)}
        </span>
        <span className="text-sm text-muted">BPM</span>
        <span className="tabular ml-auto font-condensed text-xl text-muted">
          {session.timeSignature.numerator}/{session.timeSignature.denominator}
        </span>
      </div>

      <h2 className="border-t border-line px-4 pt-3 pb-1 font-condensed text-sm font-semibold text-muted">
        Tracks
      </h2>
      <ol className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {session.tracks.length === 0 && (
          <li className="px-2 py-1 text-sm text-muted">El set está vacío.</li>
        )}
        {session.tracks.map((track) => {
          const isSelected = selected?.kind === 'track' && selected.index === track.index;
          return (
            <li
              key={`${String(track.index)}-${track.name}`}
              aria-current={isSelected ? 'true' : undefined}
              className={`flex items-center gap-2 rounded-[3px] px-2 py-1 ${isSelected ? 'bg-raised' : ''} ${track.groupIndex === null ? '' : 'pl-5'}`}
            >
              <span
                aria-hidden
                className="h-4 w-1.5 shrink-0 rounded-[1px]"
                style={{ background: track.color }}
              />
              <span className={`truncate ${track.mute ? 'text-muted line-through' : ''}`}>
                {track.name}
              </span>
              <span className="ml-auto shrink-0 text-xs text-muted">
                {track.devices[0]?.name ?? TYPE_LABEL[track.type]}
              </span>
            </li>
          );
        })}
      </ol>

      <div className="border-t border-line p-3">
        <button
          type="button"
          onClick={onUndo}
          className="w-full rounded-[3px] border border-line px-3 py-1.5 text-sm hover:bg-raised"
        >
          Deshacer el último cambio
        </button>
      </div>
    </aside>
  );
}

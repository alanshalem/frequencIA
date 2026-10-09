import type { CSSProperties } from 'react';

import type { ToolStatus, TranscriptItem } from '../../../shared/ipc';
import { localizeHint, resultHints, summarizeResult, toolLabel } from '../state/tools';
import { Led, type LedState } from './Led';

type ToolItem = Extract<TranscriptItem, { kind: 'tool' }>;

const STATUS: Record<ToolStatus, { led: LedState; text: string }> = {
  running: { led: 'busy', text: 'En curso' },
  ok: { led: 'ok', text: 'Hecho' },
  error: { led: 'error', text: 'Falló' },
  'awaiting-approval': { led: 'busy', text: 'Esperando tu aprobación' },
  denied: { led: 'off', text: 'Rechazado' },
};

interface ToolCardProps {
  item: ToolItem;
  /** Color del track que tocó la tool ("#RRGGBB"), como un clip de Live. */
  trackColor: string | null;
  onDecide?: (approvalId: string, approved: boolean) => void;
}

/** Cada acción del agente se ve como un clip: color del track, LED de estado y detalle. */
export function ToolCard({ item, trackColor, onDecide }: ToolCardProps) {
  const status = STATUS[item.status];
  const summary =
    item.status === 'ok'
      ? summarizeResult(item.name, item.output)
      : item.status === 'denied'
        ? 'Rechazado: no se hizo ningún cambio'
        : null;
  const hints = item.status === 'ok' ? resultHints(item.output) : [];
  const clip = { '--clip': trackColor ?? 'var(--color-line)' } as CSSProperties;

  return (
    <article
      style={clip}
      aria-label={`${toolLabel(item.name)}: ${status.text}`}
      className="overflow-hidden rounded-[3px] border border-line bg-panel"
    >
      <header className="flex items-center gap-2.5 border-l-4 border-l-[var(--clip)] bg-[color-mix(in_srgb,var(--clip)_9%,var(--color-panel))] px-3 py-1.5">
        <Led state={status.led} label={status.text} />
        <span className="font-condensed font-semibold tracking-wide">{toolLabel(item.name)}</span>
        {summary !== null && <span className="truncate text-sm text-muted">{summary}</span>}
        {item.durationMs !== undefined && (
          <span className="tabular ml-auto shrink-0 text-xs text-muted">
            {Math.round(item.durationMs)} ms
          </span>
        )}
      </header>

      {item.status === 'error' && item.error !== undefined && (
        <p className="border-t border-line px-3 py-2 text-sm text-led-error">
          {item.error.message}
        </p>
      )}

      {hints.length > 0 && (
        <ul className="border-t border-line px-3 py-2 text-sm text-paper/85">
          {hints.map((hint) => (
            <li key={hint}>{localizeHint(hint)}</li>
          ))}
        </ul>
      )}

      {item.status === 'awaiting-approval' && item.approvalId !== undefined && (
        <div className="flex items-center gap-3 border-t border-line px-3 py-2">
          <p className="text-sm">Esta acción cambia el set y necesita tu aprobación.</p>
          <div className="ml-auto flex gap-2">
            <button
              type="button"
              className="rounded-[3px] border border-line px-3 py-1 text-sm hover:bg-raised"
              onClick={() => onDecide?.(item.approvalId ?? '', false)}
            >
              Rechazar
            </button>
            <button
              type="button"
              className="rounded-[3px] bg-amber px-3 py-1 text-sm font-semibold text-graphite hover:bg-amber-deep"
              onClick={() => onDecide?.(item.approvalId ?? '', true)}
            >
              Aprobar
            </button>
          </div>
        </div>
      )}

      <details className="border-t border-line text-sm">
        <summary className="cursor-pointer px-3 py-1 text-xs text-muted hover:text-paper">
          Detalle
        </summary>
        <dl className="grid gap-1 px-3 pb-2">
          <dt className="text-xs text-muted">Argumentos</dt>
          <dd>
            <pre className="overflow-x-auto font-mono text-xs">
              {JSON.stringify(item.input, null, 2)}
            </pre>
          </dd>
          {item.output !== undefined && (
            <>
              <dt className="text-xs text-muted">Resultado</dt>
              <dd>
                <pre className="max-h-48 overflow-auto font-mono text-xs">
                  {JSON.stringify(item.output, null, 2)}
                </pre>
              </dd>
            </>
          )}
        </dl>
      </details>
    </article>
  );
}

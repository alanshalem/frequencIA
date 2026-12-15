import type { CSSProperties } from 'react';

import type { ToolStatus, TranscriptItem } from '../../../shared/ipc';
import { useT, type MessageKey } from '../i18n';
import { localizeHint, resultHints, summarizeResult, toolLabel } from '../state/tools';
import { Led, type LedState } from './Led';

type ToolItem = Extract<TranscriptItem, { kind: 'tool' }>;

const STATUS: Record<ToolStatus, { led: LedState; text: MessageKey }> = {
  running: { led: 'busy', text: 'toolCard.running' },
  ok: { led: 'ok', text: 'toolCard.ok' },
  error: { led: 'error', text: 'toolCard.error' },
  'awaiting-approval': { led: 'busy', text: 'toolCard.awaiting' },
  denied: { led: 'off', text: 'toolCard.denied' },
};

interface ToolCardProps {
  item: ToolItem;
  /** Color del track que tocó la tool ("#RRGGBB"), como un clip de Live. */
  trackColor: string | null;
  onDecide?: (approvalId: string, approved: boolean) => void;
}

/** Cada acción del agente se ve como un clip: color del track, LED de estado y detalle. */
export function ToolCard({ item, trackColor, onDecide }: ToolCardProps) {
  const t = useT();
  const status = { led: STATUS[item.status].led, text: t(STATUS[item.status].text) };
  const summary =
    item.status === 'ok'
      ? summarizeResult(item.name, item.output, t)
      : item.status === 'denied'
        ? t('toolCard.deniedSummary')
        : null;
  const hints = item.status === 'ok' ? resultHints(item.output) : [];
  const clip = { '--clip': trackColor ?? 'var(--color-line)' } as CSSProperties;

  return (
    <article
      style={clip}
      aria-label={t('toolCard.label', { tool: toolLabel(item.name, t), status: status.text })}
      className="overflow-hidden rounded-[3px] border border-line bg-panel"
    >
      <header className="flex items-center gap-2.5 border-l-4 border-l-[var(--clip)] bg-[color-mix(in_srgb,var(--clip)_9%,var(--color-panel))] px-3 py-1.5">
        <Led state={status.led} label={status.text} />
        <span className="font-condensed font-semibold tracking-wide">
          {toolLabel(item.name, t)}
        </span>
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
            <li key={hint}>{localizeHint(hint, t)}</li>
          ))}
        </ul>
      )}

      {item.status === 'awaiting-approval' && item.approvalId !== undefined && (
        <div className="flex items-center gap-3 border-t border-line px-3 py-2">
          <p className="text-sm">{t('toolCard.approvalPrompt')}</p>
          <div className="ml-auto flex gap-2">
            <button
              type="button"
              className="rounded-[3px] border border-line px-3 py-1 text-sm hover:bg-raised"
              onClick={() => onDecide?.(item.approvalId ?? '', false)}
            >
              {t('toolCard.reject')}
            </button>
            <button
              type="button"
              className="rounded-[3px] bg-amber px-3 py-1 text-sm font-semibold text-graphite hover:bg-amber-deep"
              onClick={() => onDecide?.(item.approvalId ?? '', true)}
            >
              {t('toolCard.approve')}
            </button>
          </div>
        </div>
      )}

      <details className="border-t border-line text-sm">
        <summary className="cursor-pointer px-3 py-1 text-xs text-muted hover:text-paper">
          {t('toolCard.details')}
        </summary>
        <dl className="grid gap-1 px-3 pb-2">
          <dt className="text-xs text-muted">{t('toolCard.arguments')}</dt>
          <dd>
            <pre className="overflow-x-auto font-mono text-xs">
              {JSON.stringify(item.input, null, 2)}
            </pre>
          </dd>
          {item.output !== undefined && (
            <>
              <dt className="text-xs text-muted">{t('toolCard.result')}</dt>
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

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';

import type { TranscriptItem } from '../../../shared/ipc';
import { toolTrackIndex } from '../state/tools';
import { ToolCard } from './ToolCard';

const SUGGESTIONS = [
  'Creá un beat house de 4 compases',
  'Armá un groove de trap a 140 BPM',
  '¿Qué tracks hay en el set?',
];

interface ChatViewProps {
  transcript: TranscriptItem[];
  busy: boolean;
  /** Color de cada track por índice, para pintar las tarjetas. */
  trackColors: string[];
  planFirst: boolean;
  modelLabel: string;
  onSend: (text: string) => void;
  onStop: () => void;
  onDecide: (approvalId: string, approved: boolean) => void;
  onTogglePlanFirst: (value: boolean) => void;
  onOpenSettings: () => void;
}

export function ChatView(props: ChatViewProps) {
  const { transcript, busy } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const last = transcript.at(-1);
  const lastText = last !== undefined && 'text' in last ? last.text.length : 0;

  // Sigue el final mientras llega texto, salvo que el usuario haya scrolleado hacia arriba.
  useEffect(() => {
    const element = scroller.current;
    if (element === null) return;
    const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 160;
    if (nearBottom) element.scrollTop = element.scrollHeight;
  }, [transcript.length, lastText]);

  return (
    <section aria-label="Chat" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
        <div aria-live="polite" className="mx-auto flex max-w-[46rem] flex-col gap-3 px-6 py-6">
          {transcript.length === 0 ? (
            <EmptyState onPick={props.onSend} disabled={busy} />
          ) : (
            transcript.map((item, index) => (
              <TranscriptRow
                key={item.id}
                item={item}
                streaming={busy && index === transcript.length - 1}
                trackColors={props.trackColors}
                onDecide={props.onDecide}
              />
            ))
          )}
        </div>
      </div>
      <Composer {...props} />
    </section>
  );
}

function EmptyState({ onPick, disabled }: { onPick: (text: string) => void; disabled: boolean }) {
  return (
    <div className="pt-[18vh]">
      <h1 className="font-condensed text-3xl font-semibold">¿Qué hacemos en el set?</h1>
      <p className="mt-2 max-w-prose text-muted">
        Pedí cambios en lenguaje natural. Cada acción aparece como un clip con el color del track
        que tocó, y todo queda editable en Live.
      </p>
      <ul className="mt-6 flex flex-wrap gap-2">
        {SUGGESTIONS.map((text) => (
          <li key={text}>
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                onPick(text);
              }}
              className="rounded-[3px] border border-line px-3 py-1.5 text-sm hover:border-amber disabled:opacity-50"
            >
              {text}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface RowProps {
  item: TranscriptItem;
  streaming: boolean;
  trackColors: string[];
  onDecide: (approvalId: string, approved: boolean) => void;
}

function TranscriptRow({ item, streaming, trackColors, onDecide }: RowProps) {
  switch (item.kind) {
    case 'user':
      return (
        <p className="mt-3 border-l-2 border-paper/60 pl-3 font-medium whitespace-pre-wrap">
          {item.text}
        </p>
      );
    case 'assistant':
      return <p className="whitespace-pre-wrap text-paper/90">{item.text}</p>;
    case 'reasoning':
      return (
        <details className="text-sm text-muted">
          <summary className="cursor-pointer select-none hover:text-paper">
            {streaming ? 'Pensando…' : 'Razonamiento'}
          </summary>
          <p className="mt-1 border-l border-line pl-3 whitespace-pre-wrap">{item.text}</p>
        </details>
      );
    case 'tool': {
      const index = toolTrackIndex(item.input, item.output);
      return (
        <ToolCard
          item={item}
          trackColor={index === null ? null : (trackColors[index] ?? null)}
          onDecide={onDecide}
        />
      );
    }
    case 'error':
      return (
        <p
          role="alert"
          className="rounded-[3px] border border-led-error/50 px-3 py-2 text-sm text-led-error"
        >
          {item.message}
        </p>
      );
  }
}

function Composer({
  busy,
  planFirst,
  modelLabel,
  onSend,
  onStop,
  onTogglePlanFirst,
  onOpenSettings,
}: ChatViewProps) {
  const [text, setText] = useState('');
  const submit = (event?: { preventDefault: () => void }): void => {
    event?.preventDefault();
    const trimmed = text.trim();
    if (trimmed === '' || busy) return;
    onSend(trimmed);
    setText('');
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Enter' && !event.shiftKey) submit(event);
  };

  return (
    <form onSubmit={submit} className="border-t border-line bg-panel/60 px-6 py-3">
      <div className="mx-auto max-w-[46rem]">
        <label htmlFor="composer" className="sr-only">
          Pedido
        </label>
        <textarea
          id="composer"
          rows={2}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
          }}
          onKeyDown={onKeyDown}
          placeholder="Pedí un cambio en el set. Enter envía, Shift+Enter agrega una línea."
          className="w-full resize-none rounded-[3px] border border-line bg-graphite px-3 py-2 placeholder:text-muted/70 focus:border-amber focus:outline-none"
        />
        <div className="mt-2 flex items-center gap-4 text-sm">
          <label className="flex cursor-pointer items-center gap-2 text-muted hover:text-paper">
            <input
              type="checkbox"
              checked={planFirst}
              onChange={(event) => {
                onTogglePlanFirst(event.target.checked);
              }}
              className="accent-amber"
            />
            Planificar primero
          </label>
          <button type="button" onClick={onOpenSettings} className="text-muted hover:text-paper">
            {modelLabel}
          </button>
          {busy ? (
            <button
              type="button"
              onClick={onStop}
              className="ml-auto rounded-[3px] border border-led-error/60 px-4 py-1.5 font-semibold text-led-error hover:bg-led-error/10"
            >
              Detener
            </button>
          ) : (
            <button
              type="submit"
              disabled={text.trim() === ''}
              className="ml-auto rounded-[3px] bg-amber px-4 py-1.5 font-semibold text-graphite hover:bg-amber-deep disabled:opacity-40"
            >
              Enviar
            </button>
          )}
        </div>
      </div>
    </form>
  );
}

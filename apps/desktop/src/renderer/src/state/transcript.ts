import type { ChatEvent, TranscriptItem } from '../../../shared/ipc';

type ToolItem = Extract<TranscriptItem, { kind: 'tool' }>;

let localIds = 0;
const nextId = (prefix: string): string => `${prefix}-${String((localIds += 1))}`;

/** Aplica un evento del agente al transcript (inmutable, para React). */
export function applyChatEvent(
  items: readonly TranscriptItem[],
  event: ChatEvent,
): TranscriptItem[] {
  switch (event.type) {
    case 'turn-start':
      return [...items, { kind: 'user', id: nextId('user'), text: event.request }];
    case 'text':
      return appendText(items, 'assistant', event.delta);
    case 'reasoning':
      return appendText(items, 'reasoning', event.delta);
    case 'tool-start': {
      const existing = findTool(items, event.toolCallId);
      if (existing !== undefined) return replaceTool(items, existing, { status: 'running' });
      return [
        ...items,
        {
          kind: 'tool',
          id: event.toolCallId,
          name: event.name,
          input: event.input,
          status: 'running',
        },
      ];
    }
    case 'tool-end': {
      const existing = findTool(items, event.toolCallId);
      const base: ToolItem = existing ?? {
        kind: 'tool',
        id: event.toolCallId,
        name: event.name,
        input: event.input,
        status: 'running',
      };
      const done: Partial<ToolItem> = event.outcome.ok
        ? { status: 'ok', output: event.outcome.output, durationMs: event.durationMs }
        : { status: 'error', error: event.outcome.error, durationMs: event.durationMs };
      return existing === undefined
        ? [...items, { ...base, ...done }]
        : replaceTool(items, existing, done);
    }
    case 'approval-request': {
      const existing = findTool(items, event.toolCallId);
      const awaiting: Partial<ToolItem> = {
        status: 'awaiting-approval',
        approvalId: event.approvalId,
      };
      if (existing !== undefined) return replaceTool(items, existing, awaiting);
      return [
        ...items,
        {
          kind: 'tool',
          id: event.toolCallId,
          name: event.toolName,
          input: event.input,
          status: 'awaiting-approval',
          approvalId: event.approvalId,
        },
      ];
    }
    case 'error':
      return [...items, { kind: 'error', id: nextId('error'), message: event.message }];
    case 'turn-end':
      // Si el turno se cortó, las tools que seguían "corriendo" no van a terminar.
      return event.aborted
        ? items.map((item) =>
            item.kind === 'tool' && item.status === 'running' ? { ...item, status: 'error' } : item,
          )
        : [...items];
    case 'step-finish':
      return [...items];
  }
}

/** Marca una aprobación como resuelta en la UI, antes de que el agente siga. */
export function resolveApproval(
  items: readonly TranscriptItem[],
  approvalId: string,
  approved: boolean,
): TranscriptItem[] {
  return items.map((item) =>
    item.kind === 'tool' && item.approvalId === approvalId
      ? { ...item, status: approved ? 'running' : 'denied' }
      : item,
  );
}

function appendText(
  items: readonly TranscriptItem[],
  kind: 'assistant' | 'reasoning',
  delta: string,
): TranscriptItem[] {
  const last = items.at(-1);
  if (last?.kind === kind) return [...items.slice(0, -1), { ...last, text: last.text + delta }];
  return [...items, { kind, id: nextId(kind), text: delta }];
}

function findTool(items: readonly TranscriptItem[], id: string): ToolItem | undefined {
  return items.find((item): item is ToolItem => item.kind === 'tool' && item.id === id);
}

function replaceTool(
  items: readonly TranscriptItem[],
  tool: ToolItem,
  patch: Partial<ToolItem>,
): TranscriptItem[] {
  return items.map((item) => (item === tool ? { ...tool, ...patch } : item));
}

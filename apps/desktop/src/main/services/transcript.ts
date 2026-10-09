import { requestFromUserTurn } from '@frequencia/core';
import type { ModelMessage } from 'ai';

import type { TranscriptItem } from '../../shared/ipc';

type ToolItem = Extract<TranscriptItem, { kind: 'tool' }>;

/** Historial guardado (ModelMessage[] del AI SDK) → lo que muestra la UI. */
export function toTranscript(messages: readonly ModelMessage[]): TranscriptItem[] {
  const items: TranscriptItem[] = [];
  const tools = new Map<string, ToolItem>();
  const byApproval = new Map<string, ToolItem>();

  messages.forEach((message, index) => {
    const id = (suffix: string | number): string => `${String(index)}-${String(suffix)}`;
    switch (message.role) {
      case 'user': {
        const text =
          typeof message.content === 'string'
            ? message.content
            : message.content.map((part) => (part.type === 'text' ? part.text : '')).join('');
        items.push({ kind: 'user', id: id('user'), text: requestFromUserTurn(text) });
        break;
      }
      case 'assistant': {
        if (typeof message.content === 'string') {
          if (message.content.trim() !== '') {
            items.push({ kind: 'assistant', id: id('text'), text: message.content });
          }
          break;
        }
        message.content.forEach((part, partIndex) => {
          if (part.type === 'text' && part.text.trim() !== '') {
            items.push({ kind: 'assistant', id: id(partIndex), text: part.text });
          } else if (part.type === 'reasoning' && part.text.trim() !== '') {
            items.push({ kind: 'reasoning', id: id(partIndex), text: part.text });
          } else if (part.type === 'tool-call') {
            const tool: ToolItem = {
              kind: 'tool',
              id: part.toolCallId,
              name: part.toolName,
              input: part.input,
              status: 'running',
            };
            tools.set(part.toolCallId, tool);
            items.push(tool);
          } else if (part.type === 'tool-approval-request') {
            const tool = tools.get(part.toolCallId);
            if (tool !== undefined) {
              tool.status = 'awaiting-approval';
              tool.approvalId = part.approvalId;
              byApproval.set(part.approvalId, tool);
            }
          }
        });
        break;
      }
      case 'tool':
        for (const part of message.content) {
          if (part.type === 'tool-result') {
            const tool = tools.get(part.toolCallId);
            if (tool !== undefined) applyOutput(tool, part.output);
          } else {
            const tool = byApproval.get(part.approvalId);
            if (tool !== undefined) tool.status = part.approved ? 'running' : 'denied';
          }
        }
        break;
      default:
        break;
    }
  });
  return items;
}

interface ToolOutput {
  type: string;
  value?: unknown;
}

function applyOutput(tool: ToolItem, output: ToolOutput): void {
  if (output.type === 'execution-denied') {
    tool.status = 'denied';
    return;
  }
  if (output.type === 'error-text' || output.type === 'error-json') {
    tool.status = 'error';
    tool.error = { code: 'ERROR', message: JSON.stringify(output.value) };
    return;
  }
  // Las tools de core devuelven { error: { code, message } } cuando fallan.
  const error = toolError(output.value);
  if (error === null) {
    tool.status = 'ok';
    tool.output = output.value;
  } else {
    tool.status = 'error';
    tool.error = error;
  }
}

function toolError(value: unknown): { code: string; message: string } | null {
  if (typeof value !== 'object' || value === null || !('error' in value)) return null;
  const error = value.error;
  if (typeof error !== 'object' || error === null) return null;
  const { code, message } = error as { code?: unknown; message?: unknown };
  return typeof code === 'string' && typeof message === 'string' ? { code, message } : null;
}

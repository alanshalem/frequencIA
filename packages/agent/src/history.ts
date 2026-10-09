import { requestFromUserTurn } from '@frequencia/core';
import type { ModelMessage } from 'ai';

interface Part {
  type: string;
  text?: string;
  toolName?: string;
}

function parts(message: ModelMessage): Part[] {
  return typeof message.content === 'string'
    ? [{ type: 'text', text: message.content }]
    : message.content;
}

function text(message: ModelMessage): string {
  return parts(message)
    .filter((part) => part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('')
    .trim();
}

/** Un turno ya cerrado → el pedido (sin el estado del set de ese momento) y la respuesta final. */
function compactTurn(turn: ModelMessage[]): ModelMessage[] {
  const [user, ...rest] = turn;
  if (user === undefined) return [];
  const request = requestFromUserTurn(text(user));
  const replies = rest.filter((message) => message.role === 'assistant');
  const answer = [...replies]
    .reverse()
    .map(text)
    .find((reply) => reply !== '');
  const tools = replies
    .flatMap(parts)
    .filter((part) => part.type === 'tool-call' && part.toolName !== undefined)
    .map((part) => part.toolName);
  const reply = answer ?? (tools.length > 0 ? `(used ${[...new Set(tools)].join(', ')})` : '');
  return [
    { role: 'user', content: request },
    ...(reply === '' ? [] : [{ role: 'assistant' as const, content: reply }]),
  ];
}

/**
 * Historial que ve el modelo: los turnos anteriores compactados (pedido + respuesta final)
 * y el último turno completo. Cada mensaje del usuario ya trae el estado actual del set, así
 * que las tool calls viejas y sus resultados solo ocupan contexto (los proveedores con
 * límites de tokens chicos, como el plan gratis de Groq, no entran con el historial entero).
 * El historial guardado no cambia: la UI lo usa para mostrar las tarjetas de las tools.
 */
export function compactHistory(messages: readonly ModelMessage[]): ModelMessage[] {
  const starts = messages.flatMap((message, index) => (message.role === 'user' ? [index] : []));
  const last = starts.at(-1);
  if (last === undefined) return [...messages];
  const compacted: ModelMessage[] = [];
  for (let i = 0; i + 1 < starts.length; i += 1) {
    compacted.push(...compactTurn(messages.slice(starts[i], starts[i + 1])));
  }
  return [...compacted, ...messages.slice(last)];
}

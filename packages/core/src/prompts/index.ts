import { readFileSync } from 'node:fs';

import type { SessionInfo } from '../domain/model.js';
import { sessionView } from '../tools/session-view.js';

const STATE_OPEN = '<current_set>';
const STATE_CLOSE = '</current_set>';

/** Lee producer.md del disco. Los bundles (Electron) pueden importarlo con `?raw` y pasarlo. */
export function loadProducerPrompt(): string {
  return readFileSync(new URL('./producer.md', import.meta.url), 'utf8');
}

/**
 * Mensaje de usuario de un turno: el estado actual del set + el pedido.
 *
 * El estado va en el mensaje (que se agrega y nunca se edita) y no en el system prompt:
 * así el system prompt queda fijo, el prompt caching funciona y el historial es
 * "append-only", como exigen los modelos que validan el thinking previo.
 */
export function buildUserTurn(request: string, session: SessionInfo): string {
  return `${STATE_OPEN}\n${JSON.stringify(sessionView(session))}\n${STATE_CLOSE}\n\n${request}`;
}

/** Inversa de buildUserTurn, para mostrar solo el pedido en la UI. */
export function requestFromUserTurn(content: string): string {
  if (!content.startsWith(STATE_OPEN)) return content;
  const end = content.indexOf(STATE_CLOSE);
  return end === -1 ? content : content.slice(end + STATE_CLOSE.length).trimStart();
}

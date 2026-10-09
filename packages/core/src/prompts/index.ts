import { readFileSync } from 'node:fs';

import type { SessionInfo } from '../domain/model.js';
import { sessionView } from '../tools/session-view.js';

const STATE_OPEN = '<current_set>';
const STATE_CLOSE = '</current_set>';
const PLAN_FIRST = '<mode>plan_first</mode>';

// Líneas del prompt que hablan de tools que no van en el set compacto.
const FULL_ONLY = /<!-- full -->\n([\s\S]*?)<!-- \/full -->\n/g;

/**
 * El prompt del productor para el set de tools que va a tener el modelo: el compacto pierde
 * las líneas de tools que no tiene; el completo, solo las marcas.
 */
export function producerPromptFor(prompt: string, options: { compact?: boolean } = {}): string {
  return prompt.replace(FULL_ONLY, options.compact === true ? '' : '$1');
}

/** Lee producer.md del disco. Los bundles (Electron) pueden importarlo con `?raw` y pasarlo. */
export function loadProducerPrompt(): string {
  return readFileSync(new URL('./producer.md', import.meta.url), 'utf8');
}

export function loadMcpPrompt(): string {
  return readFileSync(new URL('./mcp.md', import.meta.url), 'utf8');
}

// Desde acá el prompt del productor es criterio musical, válido también para MCP.
const SHARED_SECTIONS = '## Making tracks sound';

/** Instrucciones del servidor MCP: sus reglas + las secciones musicales del productor. */
export function buildMcpInstructions(mcpPrompt: string, producerPrompt: string): string {
  const start = producerPrompt.indexOf(SHARED_SECTIONS);
  if (start === -1) throw new Error(`producer prompt has no "${SHARED_SECTIONS}" section`);
  return `${mcpPrompt.trim()}\n\n${producerPromptFor(producerPrompt.slice(start)).trim()}\n`;
}

export interface UserTurnOptions {
  /** El modelo propone un plan numerado y espera el OK antes de modificar el set. */
  planFirst?: boolean;
}

/**
 * Mensaje de usuario de un turno: el estado actual del set + el pedido.
 *
 * El estado va en el mensaje (que se agrega y nunca se edita) y no en el system prompt:
 * así el system prompt queda fijo, el prompt caching funciona y el historial es
 * "append-only", como exigen los modelos que validan el thinking previo.
 */
export function buildUserTurn(
  request: string,
  session: SessionInfo,
  options: UserTurnOptions = {},
): string {
  const state = `${STATE_OPEN}\n${JSON.stringify(sessionView(session))}\n${STATE_CLOSE}`;
  const mode = options.planFirst === true ? `\n${PLAN_FIRST}` : '';
  return `${state}${mode}\n\n${request}`;
}

/** Inversa de buildUserTurn, para mostrar solo el pedido en la UI. */
export function requestFromUserTurn(content: string): string {
  if (!content.startsWith(STATE_OPEN)) return content;
  const end = content.indexOf(STATE_CLOSE);
  if (end === -1) return content;
  let rest = content.slice(end + STATE_CLOSE.length);
  if (rest.startsWith(`\n${PLAN_FIRST}`)) rest = rest.slice(PLAN_FIRST.length + 1);
  return rest.trimStart();
}

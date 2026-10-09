import { readFileSync } from 'node:fs';

import type { SessionInfo } from '../domain/model.js';
import { sessionView } from '../tools/session-view.js';

const PRODUCER_PROMPT_URL = new URL('./producer.md', import.meta.url);

export function loadProducerPrompt(): string {
  return readFileSync(PRODUCER_PROMPT_URL, 'utf8');
}

/**
 * System prompt de un turno: el prompt del productor más el estado actual del set.
 * El estado se lee antes de cada turno: así el modelo siempre "leyó antes de actuar",
 * sin gastar un paso (clave para modelos chicos).
 */
export function buildInstructions(producerPrompt: string, session: SessionInfo): string {
  return `${producerPrompt.trim()}\n\n## Current set\n\n${JSON.stringify(sessionView(session))}\n`;
}

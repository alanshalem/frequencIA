import { performance } from 'node:perf_hooks';

import {
  toolInputJsonSchema,
  type ToolContext,
  type ToolOutcome,
  type ToolRegistry,
} from '@frequencia/core';
import { jsonSchema, tool, type ToolSet } from 'ai';

export interface ToolCallStart {
  toolCallId: string;
  name: string;
  input: unknown;
}

export interface ToolCallEnd extends ToolCallStart {
  outcome: ToolOutcome;
  durationMs: number;
}

export interface ToolHooks {
  onToolStart?: (event: ToolCallStart) => void;
  onToolEnd?: (event: ToolCallEnd) => void;
}

const DESTRUCTIVE_NOTE = ' This action is destructive: confirm with the user before calling it.';

/**
 * Adaptador registry → tools del AI SDK. El modelo ve el JSON Schema completo, pero el SDK
 * no valida: valida `core`, que devuelve un error estructurado para que el modelo corrija
 * en vez de cortar el loop con una excepción.
 */
export function toAiSdkTools(
  registry: ToolRegistry,
  ctx: ToolContext,
  hooks: ToolHooks = {},
): ToolSet {
  const tools: ToolSet = {};
  for (const definition of registry.list()) {
    tools[definition.name] = tool({
      description: definition.destructive
        ? definition.description + DESTRUCTIVE_NOTE
        : definition.description,
      inputSchema: jsonSchema(toolInputJsonSchema(definition.inputSchema) as never),
      execute: async (input: unknown, { toolCallId }) => {
        const start = { toolCallId, name: definition.name, input };
        hooks.onToolStart?.(start);
        const startedAt = performance.now();
        const outcome = await definition.execute(ctx, input);
        hooks.onToolEnd?.({ ...start, outcome, durationMs: performance.now() - startedAt });
        return outcome.ok ? outcome.output : { error: outcome.error };
      },
    });
  }
  return tools;
}

/** Las tools destructivas piden aprobación del usuario (mecanismo nativo del AI SDK). */
export function approvalConfig(registry: ToolRegistry): Record<string, 'user-approval'> {
  return Object.fromEntries(
    registry
      .list()
      .filter((definition) => definition.destructive)
      .map((definition) => [definition.name, 'user-approval' as const]),
  );
}

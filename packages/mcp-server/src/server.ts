import type { ToolContext, ToolOutcome, ToolRegistry } from '@frequencia/core';
import { McpServer, type CallToolResult } from '@modelcontextprotocol/server';

export const SERVER_NAME = 'frequencia';

const DESTRUCTIVE_NOTE = ' This action is destructive: confirm with the user before calling it.';

export interface McpServerOptions {
  registry: ToolRegistry;
  context: ToolContext;
  instructions: string;
  version: string;
}

export function createMcpServer(options: McpServerOptions): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: options.version },
    { instructions: options.instructions },
  );
  registerMcpTools(server, options.registry, options.context);
  return server;
}

/**
 * Adaptador registry → tools MCP (el mismo registry que usa el agente de la app). El SDK
 * valida el input con el schema de zod; `core` lo vuelve a validar y nunca lanza.
 */
export function registerMcpTools(
  server: McpServer,
  registry: ToolRegistry,
  context: ToolContext,
): void {
  for (const definition of registry.list()) {
    server.registerTool(
      definition.name,
      {
        description: definition.destructive
          ? definition.description + DESTRUCTIVE_NOTE
          : definition.description,
        inputSchema: definition.inputSchema,
        annotations: {
          readOnlyHint: !definition.mutates,
          // En MCP el default es true: hay que decir explícitamente cuáles no lo son.
          destructiveHint: definition.destructive,
          openWorldHint: false,
        },
      },
      async (input) => toCallToolResult(await definition.execute(context, input)),
    );
  }
}

function toCallToolResult(outcome: ToolOutcome): CallToolResult {
  if (!outcome.ok) {
    return {
      content: [{ type: 'text', text: `${outcome.error.code}: ${outcome.error.message}` }],
      isError: true,
    };
  }
  return { content: [{ type: 'text', text: JSON.stringify(outcome.output) }] };
}

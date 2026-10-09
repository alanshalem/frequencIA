// Servidor MCP de la app: lo lanza el cliente MCP (Claude Code, etc.) con el ejecutable de
// frequencIA y ELECTRON_RUN_AS_NODE=1, así no hace falta tener Node instalado.
// Corre como Node puro: no puede importar nada de 'electron'.
import { buildMcpInstructions } from '@frequencia/core';
import mcpPrompt from '@frequencia/core/prompts/mcp.md?raw';
import producerPrompt from '@frequencia/core/prompts/producer.md?raw';
import { runStdioServer } from '@frequencia/mcp-server';

import packageJson from '../../package.json';

try {
  await runStdioServer({
    instructions: buildMcpInstructions(mcpPrompt, producerPrompt),
    version: packageJson.version,
    argv: process.argv.slice(2),
  });
} catch (error) {
  console.error(`frequencIA MCP: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}

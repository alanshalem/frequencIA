// Entrada de desarrollo: `pnpm mcp` (la app empaquetada usa su propio bundle de esta entrada).
import { buildMcpInstructions, loadMcpPrompt, loadProducerPrompt } from '@frequencia/core';

import packageJson from '../package.json' with { type: 'json' };
import { runStdioServer } from './stdio.js';

try {
  await runStdioServer({
    instructions: buildMcpInstructions(loadMcpPrompt(), loadProducerPrompt()),
    version: packageJson.version,
    argv: process.argv.slice(2),
  });
} catch (error) {
  console.error(`frequencIA MCP: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}

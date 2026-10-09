import type { McpSetup } from '../../shared/ipc';

const SERVER_NAME = 'frequencia';

function quote(arg: string): string {
  return /[\s"]/.test(arg) ? `"${arg.replaceAll('"', '\\"')}"` : arg;
}

/**
 * Cómo lanzar el servidor MCP desde un cliente (Claude Code, Codex, Claude Desktop): el
 * ejecutable de la app en modo Node con el bundle `mcp.js`. Sin Node instalado.
 */
export function mcpSetup(executable: string, script: string): McpSetup {
  const env = { ELECTRON_RUN_AS_NODE: '1' };
  return {
    claudeCode: [
      'claude mcp add',
      SERVER_NAME,
      '--scope user',
      `-e ELECTRON_RUN_AS_NODE=1`,
      '--',
      quote(executable),
      quote(script),
    ].join(' '),
    json: JSON.stringify(
      { mcpServers: { [SERVER_NAME]: { command: executable, args: [script], env } } },
      null,
      2,
    ),
  };
}

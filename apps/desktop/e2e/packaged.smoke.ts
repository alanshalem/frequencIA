/**
 * Smoke test de la app empaquetada (lo corre CI en Windows y macOS sobre el build real, sin
 * Live): abre la ventana con datos aislados y pide la lista de tools al servidor MCP que
 * corre con el mismo ejecutable (ELECTRON_RUN_AS_NODE).
 *
 *   tsx e2e/packaged.smoke.ts <ejecutable de la app> <resources> [captura.png]
 *
 * Playwright no puede lanzar la app empaquetada (el fuse de --inspect está apagado): se
 * conecta por el protocolo de depuración de Chromium.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

import { chromium } from 'playwright';

const [executable, resources, screenshot] = process.argv.slice(2);
if (executable === undefined || resources === undefined) {
  throw new Error('uso: packaged.smoke.ts <ejecutable> <carpeta resources> [captura.png]');
}
const PORT = 9339;
const MIN_TOOLS = 30;

function step(title: string): void {
  console.log(`▸ ${title}`);
}

async function mcpTools(): Promise<string[]> {
  const child = spawn(
    executable ?? '',
    [join(resources ?? '', 'app.asar', 'out', 'main', 'mcp.js')],
    {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: ['pipe', 'pipe', 'inherit'],
    },
  );
  const send = (message: object): void => {
    child.stdin.write(`${JSON.stringify(message)}\n`);
  };
  const lines = createInterface({ input: child.stdout });
  const tools = new Promise<string[]>((resolveTools, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('the MCP server did not answer'));
    }, 30_000);
    lines.on('line', (line) => {
      const message = JSON.parse(line) as { id?: number; result?: { tools?: { name: string }[] } };
      if (message.id === 2) {
        clearTimeout(timer);
        resolveTools((message.result?.tools ?? []).map((tool) => tool.name));
      }
    });
  });
  send({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'smoke', version: '0' },
    },
  });
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  try {
    return await tools;
  } finally {
    child.kill();
  }
}

step('MCP desde el ejecutable empaquetado');
const tools = await mcpTools();
if (tools.length < MIN_TOOLS || !tools.includes('build_drum_rack')) {
  throw new Error(`MCP listed ${String(tools.length)} tools: ${tools.join(', ')}`);
}
console.log(`  ${String(tools.length)} tools`);

step('La ventana abre y muestra el onboarding');
const userData = mkdtempSync(join(tmpdir(), 'frequencia-smoke-'));
const app = spawn(executable, [`--remote-debugging-port=${String(PORT)}`], {
  env: { ...process.env, FREQUENCIA_USER_DATA: userData },
  stdio: 'ignore',
});
try {
  let browser: Awaited<ReturnType<typeof chromium.connectOverCDP>> | null = null;
  for (let attempt = 0; attempt < 60 && browser === null; attempt += 1) {
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${String(PORT)}`);
    } catch {
      await new Promise((resolveWait) => setTimeout(resolveWait, 500));
    }
  }
  if (browser === null) throw new Error('could not connect to the app window');
  let page = browser.contexts()[0]?.pages()[0];
  for (let attempt = 0; attempt < 40 && page === undefined; attempt += 1) {
    await new Promise((resolveWait) => setTimeout(resolveWait, 250));
    page = browser.contexts()[0]?.pages()[0];
  }
  if (page === undefined) throw new Error('the app has no window');
  await page.getByRole('heading', { name: 'Conectemos con tu Live' }).waitFor({ timeout: 30_000 });
  const fonts = await page.evaluate(() => document.fonts.check('16px "Barlow"'));
  if (!fonts) throw new Error('the bundled fonts did not load');
  if (screenshot !== undefined) await page.screenshot({ path: screenshot });
  await browser.close();
  console.log('✓ App empaquetada OK');
} finally {
  app.kill();
  // Los procesos hijos de Electron tardan un poco en soltar la carpeta de datos.
  await new Promise((resolveWait) => setTimeout(resolveWait, 1500));
  rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}

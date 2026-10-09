import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const REMOTE_SCRIPT_DIR = resolve(import.meta.dirname, '../../../../remote-script');
const PYTHON =
  process.platform === 'win32'
    ? join(REMOTE_SCRIPT_DIR, '.venv', 'Scripts', 'python.exe')
    : join(REMOTE_SCRIPT_DIR, '.venv', 'bin', 'python');

export interface PythonFakeLive {
  port: number;
  stop: () => void;
}

/**
 * Arranca el Remote Script real sobre los fakes del LOM (`dev/fake_live.py`) en un puerto
 * libre y espera a que escuche. Para los tests de interoperabilidad.
 */
export function startPythonFakeLive(token: string): Promise<PythonFakeLive> {
  if (!existsSync(PYTHON)) {
    throw new Error(`${PYTHON} not found: run "uv sync" in remote-script/ first`);
  }
  const child = spawn(PYTHON, ['-m', 'dev.fake_live', '--port', '0', '--token', token], {
    cwd: REMOTE_SCRIPT_DIR,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  return new Promise((resolvePort, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => {
      reject(new Error(`fake Live exited with code ${String(code)}`));
    });
    createInterface({ input: child.stdout }).on('line', (line) => {
      const match = /listening on 127\.0\.0\.1:(\d+)/.exec(line);
      if (match?.[1] !== undefined) {
        resolvePort({ port: Number(match[1]), stop: () => child.kill() });
      }
    });
  });
}

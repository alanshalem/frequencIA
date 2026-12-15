import { execFile } from 'node:child_process';

export interface ProcessResult {
  /** null si el proceso murió por una señal (timeout incluido). */
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/**
 * Corre un proceso hasta que termina. Rechaza solo si no se pudo lanzar (el error trae
 * `code: 'ENOENT'` si falta el ejecutable); un exit code distinto de 0 es un resultado.
 */
export type ProcessRunner = (
  command: string,
  args: readonly string[],
  options: { timeoutMs: number },
) => Promise<ProcessResult>;

const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;

export const nodeProcessRunner: ProcessRunner = (command, args, options) =>
  new Promise((resolve, reject) => {
    execFile(
      command,
      [...args],
      { timeout: options.timeoutMs, maxBuffer: MAX_OUTPUT_BYTES, windowsHide: true },
      (error, stdout, stderr) => {
        if (error === null) {
          resolve({ exitCode: 0, stdout, stderr, timedOut: false });
          return;
        }
        const failure = error as NodeJS.ErrnoException & { killed?: boolean };
        if (typeof failure.code === 'number') {
          resolve({ exitCode: failure.code, stdout, stderr, timedOut: false });
        } else if (failure.killed === true) {
          resolve({ exitCode: null, stdout, stderr, timedOut: true });
        } else {
          reject(failure);
        }
      },
    );
  });

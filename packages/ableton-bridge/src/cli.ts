import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';

import { AbletonClient, type AbletonClientOptions } from './client.js';
import { AbletonError } from './errors.js';
import { DEFAULT_PORT, installProbeDevice, installRemoteScript } from './installation.js';
import { resolveConnectionOptions, resolveUserLibrary } from './connection.js';
import { runLiveCheck } from './live-check.js';
import { PROTOCOL_VERSION } from './protocol/envelope.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../..');

export const USAGE = `Uso:
  pnpm bridge:ping                     Conecta con Live y muestra versión y capacidades
  pnpm bridge:call <comando> [json]    Ejecuta un comando, p. ej. set_tempo '{"tempo":124}'
  pnpm remote:install                  Instala el Remote Script y la sonda de Max for Live en la User Library
  pnpm live:check                      Verifica el Remote Script contra Live (y deshace todo)

Opciones:
  --port <n>              Puerto del Remote Script (default: el de frequencia.json, o ${String(DEFAULT_PORT)})
  --token <t>             Token (default: el de frequencia.json)
  --user-library <dir>    Carpeta de la User Library de Ableton (default: autodetectada)`;

export interface CliIO {
  out: (line: string) => void;
  err: (line: string) => void;
}

const consoleIO: CliIO = {
  out: (line) => {
    console.log(line);
  },
  err: (line) => {
    console.error(line);
  },
};

interface Flags {
  port?: string | undefined;
  token?: string | undefined;
  'user-library'?: string | undefined;
}

class UsageError extends Error {}

/** Devuelve el exit code: 0 ok, 1 error de ejecución, 2 error de uso. */
export async function runCli(argv: string[], io: CliIO = consoleIO): Promise<number> {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        port: { type: 'string' },
        token: { type: 'string' },
        'user-library': { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
    });
    if (values.help === true) {
      io.out(USAGE);
      return 0;
    }
    const [command, ...rest] = positionals;
    switch (command) {
      case 'ping':
        await ping(values, io);
        return 0;
      case 'call':
        await call(rest, values, io);
        return 0;
      case 'install':
        await install(values, io);
        return 0;
      case 'check':
        return (await check(values, io)) ? 0 : 1;
      default:
        throw new UsageError(
          command === undefined ? 'Falta el comando.' : `Comando desconocido: ${command}`,
        );
    }
  } catch (error) {
    if (error instanceof UsageError || isParseArgsError(error)) {
      io.err(error instanceof Error ? error.message : String(error));
      io.err(USAGE);
      return 2;
    }
    io.err(formatError(error));
    return 1;
  }
}

async function ping(flags: Flags, io: CliIO): Promise<void> {
  const client = new AbletonClient(await connectionFor(flags));
  try {
    const started = performance.now();
    const hello = await client.connect();
    const elapsed = Math.round(performance.now() - started);
    const { major, minor, bugfix } = hello.live_version;
    io.out(
      `Conectado a Ableton Live ${String(major)}.${String(minor)}.${String(bugfix)} ` +
        `(script ${hello.script_version}, protocolo v${String(hello.protocol_version)}) en ${String(elapsed)} ms`,
    );
    io.out(`Capacidades: ${hello.capabilities.join(', ') || '(ninguna)'}`);
    io.out(`Comandos: ${hello.commands.join(', ')}`);
    if (hello.protocol_version !== PROTOCOL_VERSION) {
      io.err(
        `Atención: el script habla protocolo v${String(hello.protocol_version)} y este cliente v${String(PROTOCOL_VERSION)}. Reinstalalo con pnpm remote:install.`,
      );
    }
  } finally {
    client.close();
  }
}

async function call(args: string[], flags: Flags, io: CliIO): Promise<void> {
  const [cmd, json] = args;
  if (cmd === undefined) throw new UsageError('Falta el nombre del comando.');
  const params = parseParams(json);
  const client = new AbletonClient(await connectionFor(flags));
  try {
    io.out(JSON.stringify(await client.callRaw(cmd, params), null, 2));
  } finally {
    client.close();
  }
}

async function install(flags: Flags, io: CliIO): Promise<void> {
  const userLibrary = await resolveUserLibrary(flags['user-library']);
  if (userLibrary === null) {
    throw new Error(
      'No encontré la User Library de Ableton. En Live: Settings → Library → Location of User Library (sin una configurada Live no carga Remote Scripts), o pasá --user-library "<carpeta>".',
    );
  }
  const result = await installRemoteScript({
    userLibrary,
    sourceDir: join(REPO_ROOT, 'remote-script', 'FrequencIA'),
    schemasDir: join(REPO_ROOT, 'protocol', 'schemas', 'commands'),
    ...(flags.port === undefined ? {} : { port: parsePort(flags.port) }),
  });
  io.out(`Remote Script instalado en ${result.scriptDir}`);
  const probe = await installProbeDevice({
    userLibrary,
    amxdPath: join(REPO_ROOT, 'm4l', 'probe', 'FrequencIA Probe.amxd'),
  });
  io.out(
    `Sonda de Max for Live instalada en ${probe.devicePath} (Suite o Max for Live; aparece en Audio Effects > Max Audio Effect).`,
  );
  io.out(
    'Activalo en Live: Preferences → Link, Tempo & MIDI → Control Surface → FrequencIA (Input/Output: None).',
  );
  io.out('Si Live estaba abierto, reinicialo para que cargue la versión nueva.');
}

async function check(flags: Flags, io: CliIO): Promise<boolean> {
  const marks = { ok: '✓', fail: '✗', skipped: '·' } as const;
  // El undo de Live es global: si otro cliente cambia el set mientras tanto, se mezclan.
  io.out('Cerrá frequencIA y no toques el set mientras corre: usa el undo de Live.');
  const ok = await runLiveCheck(await connectionFor(flags), (result) => {
    const line = `${marks[result.status]} ${result.name} — ${result.detail}`;
    if (result.status === 'fail') io.err(line);
    else io.out(line);
  });
  io.out(ok ? 'Todo OK.' : 'Hay fallas: revisá el log del Remote Script y el set.');
  return ok;
}

function connectionFor(flags: Flags): Promise<AbletonClientOptions> {
  return resolveConnectionOptions({
    port: flags.port === undefined ? undefined : parsePort(flags.port),
    token: flags.token,
    userLibrary: flags['user-library'],
  });
}

function parsePort(value: string): number {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new UsageError(`Puerto inválido: ${value}`);
  }
  return port;
}

function parseParams(json: string | undefined): object {
  if (json === undefined) return {};
  let params: unknown;
  try {
    params = JSON.parse(json);
  } catch (error) {
    throw new UsageError(`Los parámetros no son JSON válido: ${(error as Error).message}`);
  }
  if (typeof params !== 'object' || params === null || Array.isArray(params)) {
    throw new UsageError('Los parámetros tienen que ser un objeto JSON, p. ej. {"tempo":124}');
  }
  return params;
}

function formatError(error: unknown): string {
  if (error instanceof AbletonError) return `ERROR ${error.code}: ${error.message}`;
  if (error instanceof Error) return `ERROR: ${error.message}`;
  return `ERROR: ${String(error)}`;
}

function isParseArgsError(error: unknown): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    typeof error.code === 'string' &&
    error.code.startsWith('ERR_PARSE_ARGS')
  );
}

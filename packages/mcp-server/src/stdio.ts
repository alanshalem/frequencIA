import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import {
  AbletonClient,
  BridgeAbletonGateway,
  resolveConnectionOptions,
} from '@frequencia/ableton-bridge';
import { CliAudioAnalyzer, ProbeListener } from '@frequencia/audio-analysis';
import { createProducerRegistry, FileReportStore, newSeed } from '@frequencia/core';
import { SampleDatabase } from '@frequencia/sample-library';
import { serveStdio } from '@modelcontextprotocol/server/stdio';

import { createMcpServer } from './server.js';

export interface StdioServerOptions {
  instructions: string;
  version: string;
  /** --audio-project: carpeta del proyecto uv audio-analysis. --reports-dir: carpeta de los informes de mix_report. --port, --token y --user-library pisan lo que se lee de frequencia.json. */
  argv: string[];
}

/**
 * Índice de samples de la app (lo escribe la app; acá se abre en solo lectura). Misma carpeta
 * que `app.getPath('userData')` de Electron, que en modo Node no está disponible.
 */
export function defaultSamplesDatabase(env: NodeJS.ProcessEnv = process.env): string {
  return join(userDataDir(env), 'samples.db');
}

/** Informes de mix_report: en la carpeta de datos de la app, junto al índice de samples. */
export function defaultReportsDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(userDataDir(env), 'reports');
}

function userDataDir(env: NodeJS.ProcessEnv): string {
  if (env.FREQUENCIA_USER_DATA !== undefined && env.FREQUENCIA_USER_DATA !== '') {
    return env.FREQUENCIA_USER_DATA;
  }
  const appData =
    process.platform === 'win32'
      ? (env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'))
      : process.platform === 'darwin'
        ? join(homedir(), 'Library', 'Application Support')
        : (env.XDG_CONFIG_HOME ?? join(homedir(), '.config'));
  return join(appData, 'frequencIA');
}

/**
 * Servidor MCP por stdio. stdout es el canal del protocolo: todo log va a stderr.
 * La conexión con Live es perezosa (se abre en la primera tool), así el cliente MCP puede
 * arrancar el servidor aunque Live todavía esté cerrado.
 */
export async function runStdioServer(options: StdioServerOptions): Promise<void> {
  const { values } = parseArgs({
    args: options.argv,
    options: {
      port: { type: 'string' },
      token: { type: 'string' },
      'user-library': { type: 'string' },
      samples: { type: 'string' },
      'audio-project': { type: 'string' },
      'reports-dir': { type: 'string' },
    },
  });
  const port = values.port === undefined ? undefined : Number(values.port);
  if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) {
    throw new Error(`invalid --port: ${String(values.port)}`);
  }
  const client = new AbletonClient(
    await resolveConnectionOptions({
      port,
      token: values.token,
      userLibrary: values['user-library'],
    }),
  );
  const registry = createProducerRegistry();
  const samplesPath = values.samples ?? defaultSamplesDatabase();
  const samples = existsSync(samplesPath)
    ? new SampleDatabase(samplesPath, { readOnly: true })
    : undefined;
  // La CLI de Python corre a demanda (uv): sin uv, analyze_mix devuelve un error estructurado.
  const audio = new CliAudioAnalyzer(
    values['audio-project'] === undefined ? {} : { projectDir: values['audio-project'] },
  );
  const reports = new FileReportStore(values['reports-dir'] ?? defaultReportsDir());
  // El socket UDP de las sondas se abre recién cuando probe_chain lo pide.
  const probe = new ProbeListener();
  const handle = serveStdio(
    () => {
      const server = createMcpServer({
        registry,
        context: {
          gateway: new BridgeAbletonGateway(client),
          newSeed,
          audio,
          reports,
          probe,
          ...(samples === undefined ? {} : { samples }),
        },
        instructions: options.instructions,
        version: options.version,
      });
      // Al cerrarse stdin se cierra el server: soltar el socket deja terminar el proceso.
      server.server.onclose = () => {
        client.close();
        samples?.close();
        void probe.close();
      };
      return server;
    },
    {
      onerror: (error) => {
        console.error(`frequencIA MCP: ${error.message}`);
      },
    },
  );
  process.once('SIGINT', () => {
    void handle.close().finally(() => {
      client.close();
    });
  });
}

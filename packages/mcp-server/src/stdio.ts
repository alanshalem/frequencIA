import { parseArgs } from 'node:util';

import {
  AbletonClient,
  BridgeAbletonGateway,
  resolveConnectionOptions,
} from '@frequencia/ableton-bridge';
import { createProducerRegistry, newSeed } from '@frequencia/core';
import { serveStdio } from '@modelcontextprotocol/server/stdio';

import { createMcpServer } from './server.js';

export interface StdioServerOptions {
  instructions: string;
  version: string;
  /** --port, --token y --user-library pisan lo que se lee de frequencia.json. */
  argv: string[];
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
  const handle = serveStdio(
    () => {
      const server = createMcpServer({
        registry,
        context: { gateway: new BridgeAbletonGateway(client), newSeed },
        instructions: options.instructions,
        version: options.version,
      });
      // Al cerrarse stdin se cierra el server: soltar el socket deja terminar el proceso.
      server.server.onclose = () => {
        client.close();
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

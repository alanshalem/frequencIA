import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline/promises';

import {
  AbletonClient,
  BridgeAbletonGateway,
  resolveConnectionOptions,
} from '@frequencia/ableton-bridge';

import { createModel, listOllamaModels } from '@frequencia/llm';

import { defaultDataDir, runAgentCli } from './cli.js';

// Solo la CLI de desarrollo lee .env (la app guarda las keys cifradas con safeStorage).
const DOTENV = resolve(import.meta.dirname, '../../../.env');
if (existsSync(DOTENV)) process.loadEnvFile(DOTENV);

const interactive = stdin.isTTY;
const readline = interactive ? createInterface({ input: stdin, output: stdout }) : null;
let interruptTurn: (() => void) | null = null;

// Ctrl+C corta el turno en curso; si no hay turno, sale.
const onSigint = (): void => {
  if (interruptTurn === null) process.exit(130);
  interruptTurn();
  interruptTurn = null;
};
process.on('SIGINT', onSigint);
readline?.on('SIGINT', onSigint);

process.exitCode = await runAgentCli(process.argv.slice(2), {
  io: {
    write: (text) => stdout.write(text),
    err: (line) => {
      console.error(line);
    },
    ask: readline === null ? null : (question) => readline.question(question),
    onInterrupt: (handler) => {
      interruptTurn = handler;
    },
    color: stdout.isTTY,
  },
  env: process.env,
  dataDir: defaultDataDir(process.env),
  createGateway: async (flags) => {
    const client = new AbletonClient(await resolveConnectionOptions(flags));
    const gateway = new BridgeAbletonGateway(client);
    return Object.assign(gateway, {
      close: () => {
        client.close();
      },
    });
  },
  createModel,
  listOllamaModels,
});
readline?.close();

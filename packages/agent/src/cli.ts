import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { CliAudioAnalyzer, ProbeListener } from '@frequencia/audio-analysis';
import { FileReportStore, type AbletonGateway } from '@frequencia/core';
import {
  isProviderId,
  MODEL_CATALOG,
  PROVIDERS,
  MODEL_ROLES,
  type ModelRole,
  type ModelSelection,
  type ProviderId,
  type ReasoningEffort,
  type ResolvedModel,
} from '@frequencia/llm';

import {
  DEFAULT_MAX_STEPS,
  ProducerAgent,
  type AgentEvent,
  type RoleModel,
  type TurnResult,
} from './agent.js';
import { FileConversationStore } from './conversation-store.js';

export const USAGE = `Uso: pnpm agent [pedido] [opciones]

  Con un pedido, lo ejecuta y termina:   pnpm agent "creá un beat house de 4 compases"
  Sin pedido, abre un chat. Comandos: /deshacer (Ctrl+Z en Live), /nueva, /salir.

Opciones:
  --provider <p>         ollama (default) | anthropic | openai | google | groq
  --model <id>           default: gpt-oss:20b en Ollama; el primero del catálogo en los demás
  --effort <nivel>       low | medium | high (razonamiento, si el modelo lo soporta)
  --ctx <tokens>         contexto de Ollama (default 16384)
  --conversation <id>    continúa una conversación guardada
  --planner <modelo>     modelo del primer paso de cada pedido (armar el plan)
  --executor <modelo>    modelo de los pasos que llaman a las tools
  --compactor <modelo>   reservado: el historial se compacta en código, sin modelo
                         (<modelo> = proveedor/modelo[@esfuerzo], ej. anthropic/claude-opus-5-5@medium;
                          sin el flag, el rol usa el modelo principal)
  --reasoning            muestra el razonamiento del modelo
  --max-steps <n>        límite de pasos por pedido (default ${String(DEFAULT_MAX_STEPS)})
  --port, --token, --user-library   conexión con Live (default: frequencia.json instalado)`;

const EFFORTS = ['low', 'medium', 'high'] as const;
const DIM = '\u001b[2m';
const RESET = '\u001b[0m';

export interface AgentCliIO {
  /** Escribe sin salto de línea (streaming). */
  write: (text: string) => void;
  err: (line: string) => void;
  /** Pregunta al usuario; null si no hay terminal interactiva. */
  ask: ((question: string) => Promise<string>) | null;
  /** Se llama con un callback para cortar el turno en curso (Ctrl+C). */
  onInterrupt: (handler: () => void) => void;
  color: boolean;
}

export interface AgentCliDeps {
  io: AgentCliIO;
  env: Record<string, string | undefined>;
  dataDir: string;
  createGateway: (flags: ConnectionFlags) => Promise<AbletonGateway & { close?: () => void }>;
  createModel: (selection: ModelSelection) => ResolvedModel;
  listOllamaModels: (baseURL?: string) => Promise<string[]>;
}

export interface ConnectionFlags {
  port?: number | undefined;
  token?: string | undefined;
  userLibrary?: string | undefined;
}

class UsageError extends Error {}

export async function runAgentCli(argv: string[], deps: AgentCliDeps): Promise<number> {
  const { io } = deps;
  let options: CliOptions;
  try {
    options = parseOptions(argv);
  } catch (error) {
    io.err((error as Error).message);
    io.err(USAGE);
    return 2;
  }
  if (options.help) {
    io.write(`${USAGE}\n`);
    return 0;
  }

  for (const selection of [options.selection, ...Object.values(options.roles)]) {
    const problem = await checkProvider(selection, deps);
    if (problem !== null) {
      io.err(problem);
      return 2;
    }
  }

  const gateway = await deps.createGateway(options.connection);
  const store = new FileConversationStore(join(deps.dataDir, 'conversations'));
  let conversationId = options.conversation ?? newConversationId();
  const resolved = deps.createModel(options.selection);
  const roles: Partial<Record<ModelRole, RoleModel>> = {};
  for (const role of MODEL_ROLES) {
    const selection = options.roles[role];
    if (selection !== undefined) roles[role] = deps.createModel(selection);
  }
  const audio = new CliAudioAnalyzer();
  const reports = new FileReportStore(join(deps.dataDir, 'reports'));
  const probe = new ProbeListener();
  const makeAgent = async (): Promise<ProducerAgent> =>
    new ProducerAgent({
      model: resolved.model,
      promptCaching: resolved.promptCaching,
      roles,
      providerOptions: resolved.providerOptions,
      gateway,
      audio,
      reports,
      probe,
      compact: resolved.compactTools,
      maxSteps: options.maxSteps,
      history: await store.load(conversationId),
    });
  let agent = await makeAgent();
  const render = createRenderer(io, options.showReasoning);

  const runTurn = async (turn: (signal: AbortSignal) => Promise<TurnResult>): Promise<boolean> => {
    const controller = new AbortController();
    io.onInterrupt(() => {
      controller.abort();
    });
    let result: TurnResult;
    try {
      result = await turn(controller.signal);
    } catch (error) {
      io.err(`\nNo pude leer el set de Live: ${(error as Error).message}`);
      return false;
    }
    while (result.pendingApprovals.length > 0) {
      const decisions = [];
      for (const pending of result.pendingApprovals) {
        const question = `\n¿Aprobás ${pending.toolName} ${JSON.stringify(pending.input)}? [s/N] `;
        const answer = io.ask === null ? 'n' : await io.ask(question);
        decisions.push({
          approvalId: pending.approvalId,
          approved: /^s(i|í)?$/i.test(answer.trim()),
        });
      }
      result = await agent.respondToApprovals(decisions, {
        signal: controller.signal,
        onEvent: render,
      });
    }
    io.write('\n');
    if (result.aborted) io.err('(cortado)');
    await store.save(conversationId, agent.history);
    return result.error === null && !result.aborted;
  };

  try {
    const label = resolved.entry?.label ?? options.selection.modelId;
    io.err(
      `${PROVIDERS[options.selection.provider].label} · ${label} · conversación ${conversationId}`,
    );
    if (options.prompt !== null) {
      const prompt = options.prompt;
      return (await runTurn((signal) => agent.send(prompt, { signal, onEvent: render }))) ? 0 : 1;
    }
    if (io.ask === null)
      throw new UsageError('Sin terminal interactiva: pasá el pedido como argumento.');
    for (;;) {
      const line = (await io.ask('\n> ')).trim();
      if (line === '') continue;
      if (line === '/salir' || line === '/exit') return 0;
      if (line === '/nueva') {
        conversationId = newConversationId();
        agent = await makeAgent();
        io.err(`Conversación nueva: ${conversationId}`);
        continue;
      }
      if (line === '/deshacer') {
        io.err((await gateway.undo()) ? 'Deshecho en Live.' : 'No había nada para deshacer.');
        continue;
      }
      await runTurn((signal) => agent.send(line, { signal, onEvent: render }));
    }
  } finally {
    io.err(`Para seguir esta conversación: pnpm agent --conversation ${conversationId}`);
    gateway.close?.();
    await probe.close();
  }
}

interface CliOptions {
  help: boolean;
  prompt: string | null;
  selection: ModelSelection;
  roles: Partial<Record<ModelRole, ModelSelection>>;
  conversation: string | undefined;
  showReasoning: boolean;
  maxSteps: number;
  connection: ConnectionFlags;
}

function parseOptions(argv: string[]): CliOptions {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      provider: { type: 'string', default: 'ollama' },
      model: { type: 'string' },
      effort: { type: 'string' },
      ctx: { type: 'string' },
      conversation: { type: 'string' },
      planner: { type: 'string' },
      executor: { type: 'string' },
      compactor: { type: 'string' },
      reasoning: { type: 'boolean', default: false },
      'max-steps': { type: 'string' },
      port: { type: 'string' },
      token: { type: 'string' },
      'user-library': { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const provider = values.provider;
  if (!isProviderId(provider)) throw new UsageError(`Provider desconocido: ${provider}`);
  const effort = values.effort;
  if (effort !== undefined && !(EFFORTS as readonly string[]).includes(effort)) {
    throw new UsageError(`Esfuerzo inválido: ${effort} (low | medium | high)`);
  }
  return {
    help: values.help,
    prompt: positionals.length > 0 ? positionals.join(' ') : null,
    selection: {
      provider,
      modelId: values.model ?? defaultModel(provider),
      reasoningEffort: effort as ReasoningEffort | undefined,
      contextSize: optionalInt(values.ctx, '--ctx'),
    },
    roles: Object.fromEntries(
      MODEL_ROLES.flatMap((role) => {
        const spec = values[role];
        return spec === undefined ? [] : [[role, parseRole(spec, role)] as const];
      }),
    ),
    conversation: values.conversation,
    showReasoning: values.reasoning,
    maxSteps: optionalInt(values['max-steps'], '--max-steps') ?? DEFAULT_MAX_STEPS,
    connection: {
      port: optionalInt(values.port, '--port'),
      token: values.token,
      userLibrary: values['user-library'],
    },
  };
}

/** `proveedor/modelo[@esfuerzo]`; el modelo puede llevar ':' (gpt-oss:20b). */
function parseRole(spec: string, flag: string): ModelSelection {
  const slash = spec.indexOf('/');
  if (slash <= 0 || slash === spec.length - 1) {
    throw new UsageError(`--${flag} inválido: ${spec} (usá proveedor/modelo[@esfuerzo])`);
  }
  const provider = spec.slice(0, slash);
  if (!isProviderId(provider)) throw new UsageError(`Provider desconocido: ${provider}`);
  const rest = spec.slice(slash + 1);
  const at = rest.lastIndexOf('@');
  const modelId = at === -1 ? rest : rest.slice(0, at);
  const effort = at === -1 ? undefined : rest.slice(at + 1);
  if (modelId === '') throw new UsageError(`--${flag} inválido: ${spec}`);
  if (effort !== undefined && !(EFFORTS as readonly string[]).includes(effort)) {
    throw new UsageError(`Esfuerzo inválido: ${effort} (low | medium | high)`);
  }
  return { provider, modelId, reasoningEffort: effort as ReasoningEffort | undefined };
}

function defaultModel(provider: ProviderId): string {
  if (provider === 'ollama') return 'gpt-oss:20b';
  const entry = MODEL_CATALOG.find((model) => model.provider === provider);
  if (entry === undefined) throw new UsageError(`No hay modelos en el catálogo para ${provider}`);
  return entry.modelId;
}

function optionalInt(value: string | undefined, flag: string): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) throw new UsageError(`${flag} inválido: ${value}`);
  return parsed;
}

async function checkProvider(
  selection: ModelSelection,
  deps: AgentCliDeps,
): Promise<string | null> {
  const { provider, modelId } = selection;
  if (provider === 'ollama') {
    let installed: string[];
    try {
      installed = await deps.listOllamaModels(selection.baseURL);
    } catch (error) {
      return (error as Error).message;
    }
    if (!installed.includes(modelId)) {
      return (
        `El modelo ${modelId} no está instalado en Ollama. Instalalo con: ollama pull ${modelId}\n` +
        `Instalados: ${installed.join(', ') || '(ninguno)'}`
      );
    }
    return null;
  }
  const envVar = PROVIDERS[provider].apiKeyEnv;
  if (envVar !== null && (deps.env[envVar] ?? '') === '') {
    return `Falta la API key de ${PROVIDERS[provider].label}: definí la variable de entorno ${envVar}.`;
  }
  return null;
}

function newConversationId(): string {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  return `${stamp}-${randomBytes(2).toString('hex')}`;
}

/** Imprime los eventos del agente: texto en streaming, tool calls como líneas con estado. */
export function createRenderer(
  io: AgentCliIO,
  showReasoning: boolean,
): (event: AgentEvent) => void {
  const dim = (text: string): string => (io.color ? `${DIM}${text}${RESET}` : text);
  let thinkingShown = false;
  return (event) => {
    switch (event.type) {
      case 'text':
        thinkingShown = false;
        io.write(event.delta);
        break;
      case 'reasoning':
        if (showReasoning) io.write(dim(event.delta));
        else if (!thinkingShown) io.write(dim('Pensando… '));
        thinkingShown = true;
        break;
      case 'tool-start':
        io.write(`\n  → ${event.name} ${truncate(JSON.stringify(event.input), 160)}`);
        break;
      case 'tool-end': {
        const ms = `${String(Math.round(event.durationMs))} ms`;
        io.write(
          event.outcome.ok
            ? ` ✓ ${dim(ms)}\n`
            : ` ✗ ${event.outcome.error.code}: ${truncate(event.outcome.error.message, 200)}\n`,
        );
        break;
      }
      case 'error':
        io.err(`\nError: ${event.message}`);
        break;
      default:
        break;
    }
  };
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function defaultDataDir(env: Record<string, string | undefined>): string {
  return env.FREQUENCIA_HOME ?? join(homedir(), '.frequencia');
}

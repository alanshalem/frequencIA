import {
  buildUserTurn,
  createProducerRegistry,
  loadProducerPrompt,
  producerPromptFor,
  newSeed,
  type AbletonGateway,
  type AudioAnalyzer,
  type ProbeSession,
  type ReportStore,
  type SampleRepository,
  type ToolOutcome,
  type ToolRegistry,
} from '@frequencia/core';
import type { ModelRole, ResolvedModel } from '@frequencia/llm';
import { stepCountIs, streamText, type LanguageModel, type ModelMessage, type ToolSet } from 'ai';

import { approvalConfig, toAiSdkTools } from './ai-tools.js';
import { compactHistory } from './history.js';
import { canonicalToolName } from './repair.js';

export const DEFAULT_MAX_STEPS = 20;

export type AgentEvent =
  | { type: 'text'; delta: string }
  | { type: 'reasoning'; delta: string }
  | { type: 'tool-start'; toolCallId: string; name: string; input: unknown }
  | {
      type: 'tool-end';
      toolCallId: string;
      name: string;
      input: unknown;
      outcome: ToolOutcome;
      durationMs: number;
      mutates: boolean;
    }
  | {
      type: 'approval-request';
      approvalId: string;
      toolCallId: string;
      toolName: string;
      input: unknown;
    }
  | { type: 'step-finish'; inputTokens: number | undefined; outputTokens: number | undefined }
  | { type: 'error'; message: string };

export interface PendingApproval {
  approvalId: string;
  toolCallId: string;
  toolName: string;
  input: unknown;
}

export interface TurnResult {
  /** Historial completo después del turno (para persistirlo). */
  messages: ModelMessage[];
  pendingApprovals: PendingApproval[];
  aborted: boolean;
  /** Mensaje de error si el turno falló (provider caído, API key inválida, ...). */
  error: string | null;
}

export interface TurnOptions {
  signal?: AbortSignal | undefined;
  /** Solo para send(): pedir un plan antes de modificar el set. */
  planFirst?: boolean;
  onEvent?: (event: AgentEvent) => void;
}

/** Modelo de un rol: lo mismo que devuelve `createModel`, sin lo que no hace falta. */
export type RoleModel = Pick<ResolvedModel, 'model' | 'providerOptions' | 'promptCaching'>;

export interface ProducerAgentOptions {
  model: LanguageModel;
  /** Marca el prompt de sistema y las tools como cacheables (Anthropic). */
  promptCaching?: boolean;
  /**
   * Un modelo por rol. `planner` decide el plan (primer paso del pedido), `executor` llama a las
   * tools (pasos siguientes). `compactor` queda sin uso: el historial se compacta en código
   * (history.ts), sin llamar a ningún modelo. Un rol sin definir usa `model`.
   */
  roles?: Partial<Record<ModelRole, RoleModel>>;
  providerOptions?: Record<string, Record<string, unknown>>;
  gateway: AbletonGateway;
  registry?: ToolRegistry;
  prompt?: string;
  maxSteps?: number;
  history?: ModelMessage[];
  newSeed?: () => number;
  /** Librería de samples para search_samples / load_sample. */
  samples?: SampleRepository;
  /** Analizador de audio para analyze_mix (sin él, la tool devuelve un error estructurado). */
  audio?: AudioAnalyzer;
  /** Dónde guarda mix_report sus informes (sin él, informa pero no guarda). */
  reports?: ReportStore;
  /** Escucha de las sondas de Max for Live para probe_chain (sin ella, la tool lo explica). */
  probe?: ProbeSession;
  /** Set compacto de tools y de prompt (proveedores con pocos tokens por pedido). */
  compact?: boolean;
}

export interface ApprovalDecision {
  approvalId: string;
  approved: boolean;
  reason?: string;
}

const REJECTED_BY_USER =
  'The user rejected this action in the app. Do not retry it or ask again; say it was not done.';

/** Agente productor: un turno = leer el set + streamText con las tools del registry. */
export class ProducerAgent {
  readonly #options: ProducerAgentOptions;
  readonly #registry: ToolRegistry;
  readonly #prompt: string;
  #history: ModelMessage[];

  constructor(options: ProducerAgentOptions) {
    this.#options = options;
    this.#registry =
      options.registry ??
      createProducerRegistry({
        compact: options.compact === true,
        samples: options.samples !== undefined,
      });
    this.#prompt = producerPromptFor(options.prompt ?? loadProducerPrompt(), {
      compact: options.compact === true,
    });
    this.#history = [...(options.history ?? [])];
  }

  get history(): ModelMessage[] {
    return [...this.#history];
  }

  async send(text: string, options: TurnOptions = {}): Promise<TurnResult> {
    // Leer el estado antes de actuar, siempre: va al principio del mensaje del usuario.
    const session = await this.#options.gateway.getSessionInfo();
    const content = buildUserTurn(text, session, { planFirst: options.planFirst === true });
    return this.#turn([{ role: 'user', content }], options);
  }

  /** Continúa un turno que quedó esperando aprobación de tools destructivas. */
  respondToApprovals(
    decisions: ApprovalDecision[],
    options: TurnOptions = {},
  ): Promise<TurnResult> {
    return this.#turn(
      [
        {
          role: 'tool',
          content: decisions.map((decision) => ({
            type: 'tool-approval-response' as const,
            approvalId: decision.approvalId,
            approved: decision.approved,
            // Sin motivo, algunos modelos leen el rechazo como "falta confirmar" y vuelven a pedirla.
            ...(decision.reason === undefined
              ? decision.approved
                ? {}
                : { reason: REJECTED_BY_USER }
              : { reason: decision.reason }),
          })),
        },
      ],
      options,
    );
  }

  async #turn(input: ModelMessage[], options: TurnOptions): Promise<TurnResult> {
    const emit = options.onEvent ?? (() => undefined);
    const { gateway } = this.#options;
    const messages = [...this.#history, ...input];
    // Al modelo le llegan los turnos anteriores compactados; se guarda el historial completo.
    const modelMessages = compactHistory(messages);
    const pendingApprovals: PendingApproval[] = [];
    const mutating = new Set(
      this.#registry
        .list()
        .filter((definition) => definition.mutates)
        .map((definition) => definition.name),
    );
    let aborted = false;
    let error: string | null = null;

    const tools = toAiSdkTools(
      this.#registry,
      {
        gateway,
        newSeed: this.#options.newSeed ?? newSeed,
        ...(this.#options.samples === undefined ? {} : { samples: this.#options.samples }),
        ...(this.#options.audio === undefined ? {} : { audio: this.#options.audio }),
        ...(this.#options.reports === undefined ? {} : { reports: this.#options.reports }),
        ...(this.#options.probe === undefined ? {} : { probe: this.#options.probe }),
      },
      {
        onToolStart: (event) => {
          emit({ type: 'tool-start', ...event });
        },
        onToolEnd: (event) => {
          emit({ type: 'tool-end', ...event, mutates: mutating.has(event.name) });
        },
      },
    );

    const { roles } = this.#options;
    const caching =
      this.#options.promptCaching === true ||
      Object.values(roles ?? {}).some((role) => role.promptCaching);
    const cacheable = caching ? { anthropic: { cacheControl: { type: 'ephemeral' } } } : undefined;
    if (cacheable !== undefined) markLastToolCacheable(tools, cacheable);

    const result = streamText({
      model: this.#options.model,
      instructions:
        cacheable === undefined
          ? this.#prompt
          : { role: 'system', content: this.#prompt, providerOptions: cacheable },
      prepareStep: ({ stepNumber }) => {
        // Primer paso del pedido: planificar. Los siguientes (y la continuación tras una
        // aprobación) ejecutan tools.
        const role =
          roles?.[input[0]?.role === 'user' && stepNumber === 0 ? 'planner' : 'executor'];
        return role === undefined
          ? undefined
          : { model: role.model, providerOptions: role.providerOptions as never };
      },
      messages: modelMessages,
      tools,
      toolApproval: approvalConfig(this.#registry),
      // Nombres de tool con restos de formato ("func=functions.create_track"): se corrigen.
      repairToolCall: ({ toolCall, tools: available }) => {
        const toolName = canonicalToolName(toolCall.toolName, Object.keys(available));
        return Promise.resolve(toolName === null ? null : { ...toolCall, toolName });
      },
      stopWhen: stepCountIs(this.#options.maxSteps ?? DEFAULT_MAX_STEPS),
      ...(options.signal === undefined ? {} : { abortSignal: options.signal }),
      ...(this.#options.providerOptions === undefined
        ? {}
        : { providerOptions: this.#options.providerOptions as never }),
    });

    try {
      for await (const part of result.stream) {
        switch (part.type) {
          case 'text-delta':
            emit({ type: 'text', delta: part.text });
            break;
          case 'reasoning-delta':
            emit({ type: 'reasoning', delta: part.text });
            break;
          case 'tool-approval-request': {
            const pending = {
              approvalId: part.approvalId,
              toolCallId: part.toolCall.toolCallId,
              toolName: part.toolCall.toolName,
              input: part.toolCall.input as unknown,
            };
            pendingApprovals.push(pending);
            emit({ type: 'approval-request', ...pending });
            break;
          }
          case 'finish-step':
            emit({
              type: 'step-finish',
              inputTokens: part.usage.inputTokens,
              outputTokens: part.usage.outputTokens,
            });
            break;
          case 'abort':
            aborted = true;
            break;
          case 'error':
            error = errorMessage(part.error);
            emit({ type: 'error', message: error });
            break;
          default:
            break;
        }
      }
      // Los mensajes de TODOS los pasos (finalStep.response solo trae los del último).
      const responseMessages = await result.responseMessages;
      // Un turno abortado o con error puede dejar tool calls sin resultado: no se guarda.
      // El estado real del set se vuelve a leer al empezar el próximo turno.
      if (!aborted && error === null) this.#history = [...messages, ...responseMessages];
    } catch (caught) {
      if (options.signal?.aborted === true) {
        aborted = true;
      } else if (error === null) {
        // Si el stream ya reportó el error real, no lo pisamos con el genérico del SDK.
        error = errorMessage(caught);
        emit({ type: 'error', message: error });
      }
    }
    return { messages: this.history, pendingApprovals, aborted, error };
  }
}

/** El corte de caché en la última tool cubre todo el listado de tools. */
function markLastToolCacheable(tools: ToolSet, providerOptions: Record<string, unknown>): void {
  const last = Object.values(tools).at(-1);
  if (last !== undefined) last.providerOptions = providerOptions as never;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

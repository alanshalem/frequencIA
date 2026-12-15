import { randomBytes } from 'node:crypto';

import {
  FileConversationStore,
  ProducerAgent,
  type AgentEvent,
  type ApprovalDecision,
  type ConversationSummary,
  type TurnResult,
} from '@frequencia/agent';
import type {
  AbletonGateway,
  AudioAnalyzer,
  ProbeSession,
  ReportStore,
  SampleRepository,
} from '@frequencia/core';
import type { ModelRole, ResolvedModel } from '@frequencia/llm';
import type { ModelMessage } from 'ai';

import type { Language } from '../../shared/locale';
import { createMainTranslate } from '../i18n';
import type { ChatEventMessage, OpenConversation } from '../../shared/ipc';
import { toTranscript } from './transcript';

export interface ChatServiceDeps {
  store: FileConversationStore;
  prompt: string;
  /** Librería de samples (para search_samples / load_sample). */
  samples?: () => SampleRepository;
  /** Analizador de audio para analyze_mix. */
  audio?: AudioAnalyzer;
  /** Dónde mix_report guarda sus informes (userData/reports). */
  reports?: ReportStore;
  /** Escucha de las sondas de Max for Live (probe_chain). */
  probe?: ProbeSession;
  gateway: () => Promise<AbletonGateway>;
  model: () => ResolvedModel;
  /** Modelos por rol (planner / executor); sin definir, todo va con `model`. */
  roles?: () => Partial<Record<ModelRole, ResolvedModel>>;
  planFirst: () => boolean;
  emit: (message: ChatEventMessage) => void;
  /** Idioma de los mensajes al usuario (por defecto español). */
  language?: () => Language;
  /** Después de una tool que modificó el set (para refrescar el panel de estado). */
  onSetChanged: () => void;
}

export class ConversationBusyError extends Error {
  constructor(language: Language = 'es') {
    super(createMainTranslate(language)('chat.busy'));
  }
}

/** Conversaciones del chat: un turno a la vez por conversación, eventos en streaming. */
export class ChatService {
  readonly #deps: ChatServiceDeps;
  readonly #running = new Map<string, AbortController>();

  constructor(deps: ChatServiceDeps) {
    this.#deps = deps;
  }

  list(): Promise<ConversationSummary[]> {
    return this.#deps.store.list();
  }

  async open(id: string): Promise<OpenConversation> {
    const history = await this.#deps.store.load(id);
    return { id, transcript: toTranscript(history), busy: this.#running.has(id) };
  }

  create(): OpenConversation {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    return { id: `${stamp}-${randomBytes(2).toString('hex')}`, transcript: [], busy: false };
  }

  /** Arranca el turno y vuelve enseguida: el resultado llega por eventos. */
  send(id: string, text: string): Promise<void> {
    const planFirst = this.#deps.planFirst();
    return this.#start(id, { type: 'turn-start', request: text }, (agent, signal, onEvent) =>
      agent.send(text, { signal, onEvent, planFirst }),
    );
  }

  approve(id: string, decisions: ApprovalDecision[]): Promise<void> {
    return this.#start(id, null, (agent, signal, onEvent) =>
      agent.respondToApprovals(decisions, { signal, onEvent }),
    );
  }

  stop(id: string): void {
    this.#running.get(id)?.abort();
  }

  stopAll(): void {
    for (const controller of this.#running.values()) controller.abort();
  }

  async #start(
    id: string,
    startEvent: ChatEventMessage['event'] | null,
    turn: (
      agent: ProducerAgent,
      signal: AbortSignal,
      onEvent: (event: AgentEvent) => void,
    ) => Promise<TurnResult>,
  ): Promise<void> {
    if (this.#running.has(id)) throw new ConversationBusyError(this.#deps.language?.());
    // Validar modelo (API key) antes de anunciar el turno: el error vuelve por IPC.
    const resolved = this.#deps.model();
    const roles = this.#deps.roles?.() ?? {};
    const controller = new AbortController();
    this.#running.set(id, controller);
    if (startEvent !== null) this.#emit(id, startEvent);
    void this.#run(id, resolved, roles, controller, turn);
    return Promise.resolve();
  }

  async #run(
    id: string,
    resolved: ResolvedModel,
    roles: Partial<Record<ModelRole, ResolvedModel>>,
    controller: AbortController,
    turn: (
      agent: ProducerAgent,
      signal: AbortSignal,
      onEvent: (event: AgentEvent) => void,
    ) => Promise<TurnResult>,
  ): Promise<void> {
    const onEvent = (event: AgentEvent): void => {
      this.#emit(id, event);
      if (event.type === 'tool-end' && event.mutates) this.#deps.onSetChanged();
    };
    try {
      const history: ModelMessage[] = await this.#deps.store.load(id);
      const agent = new ProducerAgent({
        model: resolved.model,
        providerOptions: resolved.providerOptions,
        promptCaching: resolved.promptCaching,
        roles,
        gateway: await this.#deps.gateway(),
        prompt: this.#deps.prompt,
        compact: resolved.compactTools,
        ...(this.#deps.samples === undefined ? {} : { samples: this.#deps.samples() }),
        ...(this.#deps.audio === undefined ? {} : { audio: this.#deps.audio }),
        ...(this.#deps.reports === undefined ? {} : { reports: this.#deps.reports }),
        ...(this.#deps.probe === undefined ? {} : { probe: this.#deps.probe }),
        history,
      });
      const result = await turn(agent, controller.signal, onEvent);
      if (result.messages.length > 0) await this.#deps.store.save(id, result.messages);
      this.#emit(id, { type: 'turn-end', aborted: result.aborted, error: result.error });
    } catch (error) {
      // Por ejemplo, Live no responde al leer el set antes del turno.
      const message = (error as Error).message;
      this.#emit(id, { type: 'error', message });
      this.#emit(id, { type: 'turn-end', aborted: false, error: message });
    } finally {
      this.#running.delete(id);
    }
  }

  #emit(conversationId: string, event: ChatEventMessage['event']): void {
    this.#deps.emit({ conversationId, event });
  }
}

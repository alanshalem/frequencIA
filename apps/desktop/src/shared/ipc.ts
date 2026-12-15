import type { AgentEvent, ConversationSummary } from '@frequencia/agent';
import type { Sample, SessionInfo } from '@frequencia/core';
import { z } from 'zod';

import { CLOUD_PROVIDERS, EFFORTS, LANGUAGE_SETTINGS, PROVIDER_IDS } from './constants';

// Contrato IPC renderer ↔ main. Los inputs se validan con zod en main (borde de confianza);
// los outputs los produce main y se tipan acá. El renderer solo importa tipos.

export { CLOUD_PROVIDERS, EFFORTS, LANGUAGE_SETTINGS, PROVIDER_IDS };

export const providerIdSchema = z.enum(PROVIDER_IDS);
export const cloudProviderSchema = z.enum(CLOUD_PROVIDERS);
export const effortSchema = z.enum(EFFORTS);

export type ProviderId = z.infer<typeof providerIdSchema>;
export type CloudProvider = z.infer<typeof cloudProviderSchema>;
export type Effort = z.infer<typeof effortSchema>;

/** Modelo de un rol del agente (null = usa el modelo principal). */
export const roleSelectionSchema = z.object({
  provider: providerIdSchema,
  modelId: z.string().trim().min(1).max(200),
  effort: effortSchema.nullable(),
});
export type RoleSelection = z.infer<typeof roleSelectionSchema>;

export const rolesSchema = z.object({
  /** Primer paso de cada pedido: armar el plan. */
  planner: roleSelectionSchema.nullable(),
  /** Pasos que llaman a las tools. */
  executor: roleSelectionSchema.nullable(),
  /** Reservado: el historial se compacta en código, sin modelo. */
  compactor: roleSelectionSchema.nullable(),
});
export type Roles = z.infer<typeof rolesSchema>;
export type RoleName = keyof Roles;

export const languageSettingSchema = z.enum(LANGUAGE_SETTINGS);
export type LanguageSetting = z.infer<typeof languageSettingSchema>;

export const settingsSchema = z.object({
  provider: providerIdSchema,
  modelId: z.string().trim().min(1).max(200),
  effort: effortSchema.nullable(),
  ollamaUrl: z.url({ protocol: /^https?$/ }),
  ollamaContext: z.int().min(4096).max(262_144),
  roles: rolesSchema,
  planFirst: z.boolean(),
  userLibrary: z.string().min(1).nullable(),
  onboardingDone: z.boolean(),
  language: languageSettingSchema,
});
export type Settings = z.infer<typeof settingsSchema>;

export const DEFAULT_SETTINGS: Settings = {
  provider: 'ollama',
  modelId: 'gpt-oss:20b',
  effort: 'low',
  ollamaUrl: 'http://localhost:11434',
  ollamaContext: 16_384,
  roles: { planner: null, executor: null, compactor: null },
  planFirst: false,
  userLibrary: null,
  onboardingDone: false,
  language: 'auto',
};

const conversationId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const sampleCategorySchema = z.enum(['drums', 'bass', 'melodic', 'fx']);

export const invokeInputs = {
  'app:bootstrap': z.void(),
  'settings:update': settingsSchema.partial(),
  'settings:set-api-key': z.object({
    provider: cloudProviderSchema,
    key: z.string().trim().min(8).max(512),
  }),
  'settings:clear-api-key': z.object({ provider: cloudProviderSchema }),
  'models:list': z.object({ provider: providerIdSchema }),
  'models:test': z.void(),
  'library:detect': z.void(),
  'library:choose': z.void(),
  'script:install': z.object({ userLibrary: z.string().min(1) }),
  'live:connect': z.void(),
  'live:undo': z.void(),
  'chat:list': z.void(),
  'chat:open': z.object({ id: conversationId }),
  'chat:new': z.void(),
  'chat:send': z.object({ id: conversationId, text: z.string().trim().min(1).max(8000) }),
  'chat:approve': z.object({
    id: conversationId,
    decisions: z.array(z.object({ approvalId: z.string().min(1), approved: z.boolean() })).min(1),
  }),
  'chat:stop': z.object({ id: conversationId }),
  'library:state': z.void(),
  'library:add-folder': z.void(),
  'library:remove-folder': z.object({ path: z.string().min(1).max(1000) }),
  'library:reindex': z.void(),
  'library:search': z.object({
    text: z.string().max(100).optional(),
    kind: z.enum(['loop', 'one-shot']).optional(),
    category: sampleCategorySchema.optional(),
    drum: z.enum(['kick', 'snare', 'clap', 'hihat', 'percussion']).optional(),
    bpmMin: z.number().min(0).max(400).optional(),
    bpmMax: z.number().min(0).max(400).optional(),
    key: z.string().max(4).optional(),
  }),
  'quickloop:generate': z.object({
    tempo: z.number().min(40).max(300),
    bars: z.int().min(1).max(16),
    categories: z.array(sampleCategorySchema).min(1).max(4),
    drums: z.enum(['auto', 'loop', 'kit']),
    seed: z
      .int()
      .min(0)
      .max(2 ** 31)
      .optional(),
    replaceLast: z.boolean(),
  }),
  'quickloop:play': z.void(),
  'quickloop:stop': z.void(),
  'mcp:setup': z.void(),
  'mcp:copy': z.enum(['claudeCode', 'json']),
} as const;

export type InvokeChannel = keyof typeof invokeInputs;
export type InvokeInput<C extends InvokeChannel> = z.input<(typeof invokeInputs)[C]>;
export type ParsedInput<C extends InvokeChannel> = z.output<(typeof invokeInputs)[C]>;

export type KeyStatus = Record<CloudProvider, boolean>;

export interface Bootstrap {
  settings: Settings;
  keys: KeyStatus;
  /** false si el sistema no puede cifrar (sin safeStorage no se guardan keys). */
  canStoreKeys: boolean;
}

export interface ModelOption {
  modelId: string;
  label: string;
  reasoning: Effort[];
  pricePerMTok: { input: number; output: number } | null;
}

export interface ModelList {
  provider: ProviderId;
  models: ModelOption[];
  /** Por ejemplo, "Ollama no está corriendo". */
  error: string | null;
}

export interface ModelTestResult {
  ok: boolean;
  ms: number;
  detail: string;
}

export interface LibraryDetection {
  userLibrary: string | null;
  /** Live tiene una User Library configurada (si no, no escanea Remote Scripts). */
  configuredInLive: boolean;
  liveVersion: string | null;
  scriptInstalled: boolean;
}

/** Cómo conectar un cliente MCP (Claude Code u otro) a frequencIA. */
export interface McpSetup {
  /** Comando para registrar el servidor en Claude Code. */
  claudeCode: string;
  /** Config `mcpServers` para clientes que usan JSON (Claude Desktop, Cursor…). */
  json: string;
}

export interface LibraryFolderView {
  path: string;
  sampleCount: number;
  indexedAt: number | null;
}

export interface LibraryState {
  folders: LibraryFolderView[];
  total: number;
  /** Indexación en curso (null si no hay). */
  indexing: { folder: string; scanned: number } | null;
  /** Resumen de la última indexación, o su error. */
  lastResult: string | null;
}

export type SampleView = Sample;

export interface QuickLoopView {
  seed: number;
  tempo: number;
  bars: number;
  parts: {
    trackName: string;
    type: 'loop' | 'one-shot' | 'drum-pad';
    category: string;
    sample: string;
    sampleId: number;
  }[];
  /** Categorías pedidas para las que no hubo samples. */
  missing: string[];
}

export interface HelloInfo {
  liveVersion: string;
  scriptVersion: string;
  capabilities: string[];
}

export interface LiveStatus {
  connected: boolean;
  hello: HelloInfo | null;
  session: SessionInfo | null;
  error: string | null;
}

export type ToolStatus = 'running' | 'ok' | 'error' | 'awaiting-approval' | 'denied';

export type TranscriptItem =
  | { kind: 'user'; id: string; text: string }
  | { kind: 'assistant'; id: string; text: string }
  | { kind: 'reasoning'; id: string; text: string }
  | {
      kind: 'tool';
      id: string;
      name: string;
      input: unknown;
      status: ToolStatus;
      output?: unknown;
      error?: { code: string; message: string };
      durationMs?: number;
      approvalId?: string;
    }
  | { kind: 'error'; id: string; message: string };

export interface OpenConversation {
  id: string;
  transcript: TranscriptItem[];
  /** Hay un turno en curso (por ejemplo, al reabrir mientras responde). */
  busy: boolean;
}

export type ChatEvent =
  | AgentEvent
  | { type: 'turn-start'; request: string }
  | { type: 'turn-end'; aborted: boolean; error: string | null };

export interface ChatEventMessage {
  conversationId: string;
  event: ChatEvent;
}

export interface InvokeOutputs {
  'app:bootstrap': Bootstrap;
  'settings:update': Settings;
  'settings:set-api-key': KeyStatus;
  'settings:clear-api-key': KeyStatus;
  'models:list': ModelList;
  'models:test': ModelTestResult;
  'library:detect': LibraryDetection;
  'library:choose': string | null;
  'script:install': { scriptDir: string };
  'live:connect': LiveStatus;
  'live:undo': { undone: boolean };
  'chat:list': ConversationSummary[];
  'chat:open': OpenConversation;
  'chat:new': OpenConversation;
  'chat:send': null;
  'chat:approve': null;
  'chat:stop': null;
  'mcp:setup': McpSetup;
  'library:state': LibraryState;
  'library:add-folder': LibraryState;
  'library:remove-folder': LibraryState;
  'library:reindex': null;
  'library:search': SampleView[];
  'quickloop:generate': QuickLoopView;
  'quickloop:play': null;
  'quickloop:stop': null;
  'mcp:copy': null;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: { message: string } };

/** API que el preload expone como window.frequencia. */
export interface FrequenciaApi {
  invoke<C extends InvokeChannel>(
    channel: C,
    ...input: InvokeInput<C> extends undefined ? [] : [InvokeInput<C>]
  ): Promise<Result<InvokeOutputs[C]>>;
  onChatEvent(listener: (message: ChatEventMessage) => void): () => void;
  onLiveStatus(listener: (status: LiveStatus) => void): () => void;
  onLibraryState(listener: (state: LibraryState) => void): () => void;
}

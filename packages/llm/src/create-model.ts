import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createGroq } from '@ai-sdk/groq';
import { createOpenAI } from '@ai-sdk/openai';
import type { LanguageModel } from 'ai';
import { createOllama } from 'ai-sdk-ollama';

import {
  findModel,
  needsCompactTools,
  ollamaReasoningFor,
  type ModelEntry,
  type ProviderId,
  type ReasoningEffort,
} from './catalog.js';

// Las definiciones de tools ocupan bastante: con menos contexto los modelos locales se pierden.
export const DEFAULT_OLLAMA_CONTEXT = 16_384;
export const DEFAULT_OLLAMA_URL = 'http://localhost:11434';

export interface ModelSelection {
  provider: ProviderId;
  modelId: string;
  /** Si falta, el SDK de cada provider lee su variable de entorno. */
  apiKey?: string | undefined;
  /** Solo Ollama. */
  baseURL?: string | undefined;
  /** undefined = el default del modelo (o sin razonamiento si no lo soporta). */
  reasoningEffort?: ReasoningEffort | undefined;
  /** Solo Ollama: num_ctx. */
  contextSize?: number | undefined;
}

export type ProviderOptions = Record<string, Record<string, unknown>>;

/** Roles del agente: cada uno puede tener su propio modelo (si falta, se usa el principal). */
export const MODEL_ROLES = ['planner', 'executor', 'compactor'] as const;
export type ModelRole = (typeof MODEL_ROLES)[number];

export interface ResolvedModel {
  /** Anthropic: el prompt de sistema y las tools se marcan como cacheables. */
  promptCaching: boolean;
  /** El proveedor limita mucho los tokens por pedido: usar el set compacto de tools. */
  compactTools: boolean;
  model: LanguageModel;
  /** Se pasa tal cual a streamText. */
  providerOptions: ProviderOptions;
  /** Entrada del catálogo, si el modelo es conocido. */
  entry: ModelEntry | undefined;
}

export function createModel(selection: ModelSelection): ResolvedModel {
  return {
    ...resolveModel(selection),
    compactTools: needsCompactTools(selection.provider, selection.modelId),
    promptCaching: selection.provider === 'anthropic',
  };
}

function resolveModel(
  selection: ModelSelection,
): Omit<ResolvedModel, 'compactTools' | 'promptCaching'> {
  const { provider, modelId, apiKey } = selection;
  const entry = findModel(provider, modelId);
  const effort = supportedEffort(selection, entry);

  switch (provider) {
    case 'anthropic':
      return {
        model: createAnthropic({ ...(apiKey === undefined ? {} : { apiKey }) })(modelId),
        providerOptions: {
          anthropic: {
            // Adaptive thinking; "summarized" para poder mostrar el "Pensando…" en la UI.
            thinking: { type: 'adaptive', display: 'summarized' },
            ...(effort === undefined ? {} : { effort }),
          },
        },
        entry,
      };
    case 'openai':
      return {
        model: createOpenAI({ ...(apiKey === undefined ? {} : { apiKey }) })(modelId),
        providerOptions: effort === undefined ? {} : { openai: { reasoningEffort: effort } },
        entry,
      };
    case 'google':
      return {
        model: createGoogleGenerativeAI({ ...(apiKey === undefined ? {} : { apiKey }) })(modelId),
        providerOptions:
          effort === undefined
            ? {}
            : { google: { thinkingConfig: { thinkingLevel: effort, includeThoughts: true } } },
        entry,
      };
    case 'groq':
      return {
        model: createGroq({ ...(apiKey === undefined ? {} : { apiKey }) })(modelId),
        providerOptions: effort === undefined ? {} : { groq: { reasoningEffort: effort } },
        entry,
      };
    case 'ollama': {
      const ollama = createOllama({ baseURL: selection.baseURL ?? DEFAULT_OLLAMA_URL });
      const levels = ollamaReasoningFor(modelId);
      // gpt-oss acepta niveles; los demás modelos con razonamiento, solo true/false.
      const think = effort === undefined ? undefined : levels.length > 1 ? effort : true;
      return {
        model: ollama(modelId, {
          options: { num_ctx: selection.contextSize ?? DEFAULT_OLLAMA_CONTEXT },
          ...(think === undefined ? {} : { think }),
        }),
        providerOptions: {},
        entry,
      };
    }
  }
}

function supportedEffort(
  selection: ModelSelection,
  entry: ModelEntry | undefined,
): ReasoningEffort | undefined {
  const effort = selection.reasoningEffort;
  if (effort === undefined) return undefined;
  const levels =
    selection.provider === 'ollama' ? ollamaReasoningFor(selection.modelId) : entry?.reasoning;
  // Modelo fuera del catálogo (cloud): se confía en el usuario y se manda el nivel.
  if (levels === undefined) return effort;
  return levels.length === 0 ? undefined : effort;
}

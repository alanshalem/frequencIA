import { performance } from 'node:perf_hooks';

import {
  createModel,
  listOllamaModels,
  MODEL_CATALOG,
  MODEL_ROLES,
  ollamaReasoningFor,
  PROVIDERS,
  type ModelRole,
  type ResolvedModel,
} from '@frequencia/llm';
import { generateText, stepCountIs, tool } from 'ai';
import { z } from 'zod';

import type {
  ModelList,
  ModelOption,
  ModelTestResult,
  ProviderId,
  Settings,
} from '../../shared/ipc';
import type { Language } from '../../shared/locale';
import { createMainTranslate } from '../i18n';

export class MissingApiKeyError extends Error {}

export async function listModels(
  provider: ProviderId,
  settings: Settings,
  listOllama: typeof listOllamaModels = listOllamaModels,
  language: Language = 'es',
): Promise<ModelList> {
  const t = createMainTranslate(language);
  if (provider !== 'ollama') {
    const models: ModelOption[] = MODEL_CATALOG.filter((entry) => entry.provider === provider).map(
      (entry) => ({
        modelId: entry.modelId,
        label: entry.label,
        reasoning: [...entry.reasoning],
        pricePerMTok: entry.pricePerMTok,
      }),
    );
    return { provider, models, error: null };
  }
  try {
    const installed = await listOllama(settings.ollamaUrl);
    return {
      provider,
      models: installed.map((modelId) => ({
        modelId,
        label: modelId,
        reasoning: [...ollamaReasoningFor(modelId)],
        pricePerMTok: { input: 0, output: 0 },
      })),
      error: installed.length === 0 ? t('models.ollamaNoModels') : null,
    };
  } catch {
    return {
      provider,
      models: [],
      error: t('models.ollamaDown', { url: settings.ollamaUrl }),
    };
  }
}

/** Crea el modelo de los ajustes actuales. Falla claro si falta la API key. */
export function resolveModel(
  settings: Settings,
  apiKey: (provider: Exclude<ProviderId, 'ollama'>) => string | undefined,
  language: Language = 'es',
): ResolvedModel {
  return resolveSelection(settings, settings, apiKey, language);
}

/** Modelos de los roles configurados; los roles sin configurar no aparecen (usan el principal). */
export function resolveRoles(
  settings: Settings,
  apiKey: (provider: Exclude<ProviderId, 'ollama'>) => string | undefined,
  language: Language = 'es',
): Partial<Record<ModelRole, ResolvedModel>> {
  const resolved: Partial<Record<ModelRole, ResolvedModel>> = {};
  for (const role of MODEL_ROLES) {
    const selection = settings.roles[role];
    if (selection !== null)
      resolved[role] = resolveSelection(settings, selection, apiKey, language);
  }
  return resolved;
}

function resolveSelection(
  settings: Settings,
  selection: { provider: ProviderId; modelId: string; effort: Settings['effort'] },
  apiKey: (provider: Exclude<ProviderId, 'ollama'>) => string | undefined,
  language: Language,
): ResolvedModel {
  const { provider } = selection;
  const key = provider === 'ollama' ? undefined : apiKey(provider);
  if (provider !== 'ollama' && key === undefined) {
    throw new MissingApiKeyError(
      createMainTranslate(language)('models.missingApiKey', {
        provider: PROVIDERS[provider].label,
      }),
    );
  }
  return createModel({
    provider,
    modelId: selection.modelId,
    apiKey: key,
    baseURL: settings.ollamaUrl,
    contextSize: settings.ollamaContext,
    reasoningEffort: selection.effort ?? undefined,
  });
}

const TEST_TIMEOUT_MS = 90_000;

/**
 * Botón "Probar": un pedido mínimo con una tool falsa para verificar que el modelo
 * soporta tool calling. Cuesta muy pocos tokens.
 */
export async function testModel(
  resolved: ResolvedModel,
  language: Language = 'es',
): Promise<ModelTestResult> {
  const t = createMainTranslate(language);
  const startedAt = performance.now();
  let pinged: boolean;
  try {
    const result = await generateText({
      model: resolved.model,
      providerOptions: resolved.providerOptions as never,
      tools: {
        ping: tool({
          description: 'Connectivity check. Call it when asked.',
          inputSchema: z.object({}),
          execute: () => Promise.resolve('pong'),
        }),
      },
      prompt: 'Call the ping tool once, then reply with the single word: ok.',
      stopWhen: stepCountIs(2),
      maxOutputTokens: 1024,
      abortSignal: AbortSignal.timeout(TEST_TIMEOUT_MS),
    });
    pinged = result.steps.some((step) => step.toolCalls.some((call) => call.toolName === 'ping'));
  } catch (error) {
    return { ok: false, ms: elapsed(startedAt), detail: (error as Error).message };
  }
  return pinged
    ? { ok: true, ms: elapsed(startedAt), detail: t('models.testOk') }
    : {
        ok: false,
        ms: elapsed(startedAt),
        detail: t('models.testNoTool'),
      };
}

function elapsed(startedAt: number): number {
  return Math.round(performance.now() - startedAt);
}

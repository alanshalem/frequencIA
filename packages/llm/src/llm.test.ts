import { describe, expect, it } from 'vitest';

import {
  findModel,
  MODEL_CATALOG,
  needsCompactTools,
  ollamaReasoningFor,
  PROVIDERS,
} from './catalog.js';
import { createModel, DEFAULT_OLLAMA_CONTEXT } from './create-model.js';
import { listOllamaModels, OllamaUnavailableError } from './ollama.js';

function modelInfo(model: unknown): { provider: string; modelId: string } {
  return model as { provider: string; modelId: string };
}

describe('MODEL_CATALOG', () => {
  it('has unique entries for known providers, with sane prices', () => {
    const keys = MODEL_CATALOG.map((entry) => `${entry.provider}/${entry.modelId}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const entry of MODEL_CATALOG) {
      expect(PROVIDERS[entry.provider]).toBeDefined();
      if (entry.pricePerMTok !== null) {
        expect(entry.pricePerMTok.output).toBeGreaterThanOrEqual(entry.pricePerMTok.input);
      }
    }
  });

  it('includes the local model used in development', () => {
    expect(findModel('ollama', 'gpt-oss:20b')?.tools).toBe(true);
  });

  it('infers reasoning support for Ollama families', () => {
    expect(ollamaReasoningFor('gpt-oss:20b')).toEqual(['low', 'medium', 'high']);
    expect(ollamaReasoningFor('qwen3:4b')).toEqual(['high']);
    expect(ollamaReasoningFor('qwen2.5-coder:3b')).toEqual([]);
  });
});

describe('createModel', () => {
  it('anthropic: adaptive thinking with summarized display plus effort', () => {
    const resolved = createModel({
      provider: 'anthropic',
      modelId: 'claude-sonnet-5-5',
      apiKey: 'test',
      reasoningEffort: 'low',
    });
    expect(modelInfo(resolved.model).modelId).toBe('claude-sonnet-5-5');
    expect(resolved.providerOptions).toEqual({
      anthropic: { thinking: { type: 'adaptive', display: 'summarized' }, effort: 'low' },
    });
    expect(resolved.entry?.pricePerMTok).toEqual({ input: 2, output: 10 });
  });

  it.each([
    ['openai', 'gpt-5.6', { openai: { reasoningEffort: 'high' } }],
    [
      'google',
      'gemini-pro-latest',
      { google: { thinkingConfig: { thinkingLevel: 'high', includeThoughts: true } } },
    ],
    ['groq', 'openai/gpt-oss-120b', { groq: { reasoningEffort: 'high' } }],
  ] as const)('%s maps the effort to its provider options', (provider, modelId, expected) => {
    const resolved = createModel({ provider, modelId, apiKey: 'test', reasoningEffort: 'high' });
    expect(modelInfo(resolved.model).modelId).toBe(modelId);
    expect(resolved.providerOptions).toEqual(expected);
  });

  it('drops the effort for models that do not reason', () => {
    const resolved = createModel({
      provider: 'groq',
      modelId: 'qwen/qwen3.6-27b',
      apiKey: 'test',
      reasoningEffort: 'high',
    });
    expect(resolved.providerOptions).toEqual({});
  });

  it('sends no reasoning options when no effort is chosen', () => {
    expect(
      createModel({ provider: 'openai', modelId: 'gpt-5.6', apiKey: 'x' }).providerOptions,
    ).toEqual({});
  });

  it('ollama: builds a local model (num_ctx and think go in the model settings)', () => {
    const resolved = createModel({
      provider: 'ollama',
      modelId: 'gpt-oss:20b',
      reasoningEffort: 'low',
    });
    expect(modelInfo(resolved.model).modelId).toBe('gpt-oss:20b');
    expect(resolved.providerOptions).toEqual({});
    expect(DEFAULT_OLLAMA_CONTEXT).toBeGreaterThanOrEqual(16_384);
  });
});

describe('listOllamaModels', () => {
  it('returns the installed model names, sorted', async () => {
    const fakeFetch = (() =>
      Promise.resolve(
        new Response(JSON.stringify({ models: [{ name: 'qwen3:4b' }, { name: 'gpt-oss:20b' }] })),
      )) as typeof fetch;
    await expect(listOllamaModels('http://x', fakeFetch)).resolves.toEqual([
      'gpt-oss:20b',
      'qwen3:4b',
    ]);
  });

  it('explains when Ollama is not running', async () => {
    const refused = (() => Promise.reject(new TypeError('fetch failed'))) as typeof fetch;
    await expect(listOllamaModels('http://localhost:1', refused)).rejects.toBeInstanceOf(
      OllamaUnavailableError,
    );
  });
});

describe('needsCompactTools', () => {
  it('is true for providers whose free tier caps a request at ~8000 tokens', () => {
    expect(needsCompactTools('groq', 'openai/gpt-oss-120b')).toBe(true);
    expect(needsCompactTools('anthropic', 'claude-opus-5-5')).toBe(false);
    expect(needsCompactTools('ollama', 'gpt-oss:20b')).toBe(false);
    expect(
      createModel({ provider: 'groq', modelId: 'openai/gpt-oss-20b', apiKey: 'k' }).compactTools,
    ).toBe(true);
  });
});

describe('prompt caching flag', () => {
  it('is on for Anthropic and off for every other provider', () => {
    const on = (provider: 'anthropic' | 'openai' | 'google' | 'groq' | 'ollama') =>
      createModel({ provider, modelId: 'x', apiKey: 'k' }).promptCaching;
    expect(on('anthropic')).toBe(true);
    expect([on('openai'), on('google'), on('groq'), on('ollama')]).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });
});

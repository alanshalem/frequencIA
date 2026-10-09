// Registry de datos de modelos (reemplaza el "comentar líneas" del módulo original).
// Precios en USD por millón de tokens: solo los verificados; null = desconocido.

export type ProviderId = 'anthropic' | 'openai' | 'google' | 'groq' | 'ollama';
export type ReasoningEffort = 'low' | 'medium' | 'high';

export interface ProviderInfo {
  label: string;
  /** Variable de entorno que el SDK del provider lee si no se pasa apiKey. */
  apiKeyEnv: string | null;
  local: boolean;
}

export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  anthropic: { label: 'Anthropic', apiKeyEnv: 'ANTHROPIC_API_KEY', local: false },
  openai: { label: 'OpenAI', apiKeyEnv: 'OPENAI_API_KEY', local: false },
  google: { label: 'Google', apiKeyEnv: 'GOOGLE_GENERATIVE_AI_API_KEY', local: false },
  groq: { label: 'Groq', apiKeyEnv: 'GROQ_API_KEY', local: false },
  ollama: { label: 'Ollama (local)', apiKeyEnv: null, local: true },
};

export interface ModelEntry {
  provider: ProviderId;
  modelId: string;
  label: string;
  /** Niveles de razonamiento que se pueden elegir; vacío si el modelo no razona (o no se controla). */
  reasoning: readonly ReasoningEffort[];
  pricePerMTok: { input: number; output: number } | null;
  tools: boolean;
  contextWindow: number | null;
  /**
   * Tokens por pedido (entrada + salida) que permite el plan gratis del proveedor, si es chico.
   * Con un límite así el agente usa el set compacto de tools.
   */
  requestTokenLimit?: number;
}

/** Debajo de esto, el set completo de tools más el estado del set no entra con margen. */
const COMPACT_BELOW_TOKENS = 12_000;

export function needsCompactTools(provider: ProviderId, modelId: string): boolean {
  const limit = findModel(provider, modelId)?.requestTokenLimit;
  return limit !== undefined && limit < COMPACT_BELOW_TOKENS;
}

const ALL_EFFORTS = ['low', 'medium', 'high'] as const;

export const MODEL_CATALOG: readonly ModelEntry[] = [
  // Anthropic: precios y contexto de la referencia oficial (2026-10).
  {
    provider: 'anthropic',
    modelId: 'claude-opus-5-5',
    label: 'Claude Opus 5.5',
    reasoning: ALL_EFFORTS,
    pricePerMTok: { input: 4, output: 20 },
    tools: true,
    contextWindow: 1_000_000,
  },
  {
    provider: 'anthropic',
    modelId: 'claude-sonnet-5-5',
    label: 'Claude Sonnet 5.5',
    reasoning: ALL_EFFORTS,
    pricePerMTok: { input: 2, output: 10 },
    tools: true,
    contextWindow: 1_000_000,
  },
  {
    provider: 'anthropic',
    modelId: 'claude-haiku-5-5',
    label: 'Claude Haiku 5.5',
    reasoning: ALL_EFFORTS,
    pricePerMTok: { input: 0.1, output: 0.5 },
    tools: true,
    contextWindow: 1_000_000,
  },
  {
    provider: 'anthropic',
    modelId: 'claude-fable-5-1',
    label: 'Claude Fable 5.1',
    reasoning: ALL_EFFORTS,
    pricePerMTok: { input: 10, output: 50 },
    tools: true,
    contextWindow: 1_000_000,
  },
  // OpenAI / Google / Groq: IDs tomados de los tipos de @ai-sdk/*; precios sin verificar.
  {
    provider: 'openai',
    modelId: 'gpt-5.6',
    label: 'GPT-5.6',
    reasoning: ALL_EFFORTS,
    pricePerMTok: null,
    tools: true,
    contextWindow: null,
  },
  {
    provider: 'openai',
    modelId: 'gpt-5.4-mini',
    label: 'GPT-5.4 mini',
    reasoning: ALL_EFFORTS,
    pricePerMTok: null,
    tools: true,
    contextWindow: null,
  },
  {
    provider: 'google',
    modelId: 'gemini-pro-latest',
    label: 'Gemini Pro (latest)',
    reasoning: ALL_EFFORTS,
    pricePerMTok: null,
    tools: true,
    contextWindow: null,
  },
  {
    provider: 'google',
    modelId: 'gemini-flash-latest',
    label: 'Gemini Flash (latest)',
    reasoning: ALL_EFFORTS,
    pricePerMTok: null,
    tools: true,
    contextWindow: null,
  },
  {
    provider: 'groq',
    modelId: 'openai/gpt-oss-120b',
    label: 'gpt-oss 120B (Groq)',
    reasoning: ALL_EFFORTS,
    pricePerMTok: null,
    tools: true,
    contextWindow: null,
    requestTokenLimit: 8000,
  },
  {
    provider: 'groq',
    modelId: 'openai/gpt-oss-20b',
    label: 'gpt-oss 20B (Groq)',
    reasoning: ALL_EFFORTS,
    pricePerMTok: null,
    tools: true,
    contextWindow: null,
    requestTokenLimit: 8000,
  },
  {
    provider: 'groq',
    modelId: 'qwen/qwen3.6-27b',
    label: 'Qwen 3.6 27B (Groq)',
    reasoning: [],
    pricePerMTok: null,
    tools: true,
    contextWindow: null,
    requestTokenLimit: 8000,
  },
  // Ollama: los instalados se listan en runtime (/api/tags); estos son los recomendados.
  {
    provider: 'ollama',
    modelId: 'gpt-oss:20b',
    label: 'gpt-oss 20B (local)',
    reasoning: ALL_EFFORTS,
    pricePerMTok: { input: 0, output: 0 },
    tools: true,
    contextWindow: 131_072,
  },
  {
    provider: 'ollama',
    modelId: 'qwen3:4b',
    label: 'Qwen3 4B (local)',
    reasoning: ['high'],
    pricePerMTok: { input: 0, output: 0 },
    tools: true,
    contextWindow: 40_960,
  },
];

export function findModel(provider: ProviderId, modelId: string): ModelEntry | undefined {
  return MODEL_CATALOG.find((entry) => entry.provider === provider && entry.modelId === modelId);
}

/**
 * Para modelos de Ollama que no están en el catálogo, se infiere por familia.
 * gpt-oss acepta niveles; qwen3 y deepseek-r1 solo encendido/apagado.
 */
export function ollamaReasoningFor(modelId: string): readonly ReasoningEffort[] {
  if (modelId.startsWith('gpt-oss')) return ALL_EFFORTS;
  if (modelId.startsWith('qwen3') || modelId.startsWith('deepseek-r1')) return ['high'];
  return [];
}

export function isProviderId(value: string): value is ProviderId {
  return Object.hasOwn(PROVIDERS, value);
}

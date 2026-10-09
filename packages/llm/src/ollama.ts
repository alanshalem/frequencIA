import { z } from 'zod';

import { DEFAULT_OLLAMA_URL } from './create-model.js';

const tagsSchema = z.object({
  models: z.array(z.object({ name: z.string(), size: z.number().optional() })),
});

export class OllamaUnavailableError extends Error {
  constructor(baseURL: string, cause: unknown) {
    super(`Ollama is not running at ${baseURL} (start it with "ollama serve")`, { cause });
    this.name = 'OllamaUnavailableError';
  }
}

/** Modelos instalados en Ollama (GET /api/tags). */
export async function listOllamaModels(
  baseURL: string = DEFAULT_OLLAMA_URL,
  fetchImpl: typeof fetch = fetch,
): Promise<string[]> {
  let response: Response;
  try {
    response = await fetchImpl(`${baseURL.replace(/\/$/, '')}/api/tags`, {
      signal: AbortSignal.timeout(3000),
    });
  } catch (error) {
    throw new OllamaUnavailableError(baseURL, error);
  }
  if (!response.ok) {
    throw new OllamaUnavailableError(baseURL, new Error(`HTTP ${String(response.status)}`));
  }
  const tags = tagsSchema.parse(await response.json());
  return tags.models.map((model) => model.name).sort();
}

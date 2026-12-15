// Constantes sin dependencias: el renderer las importa sin arrastrar zod.
export const PROVIDER_IDS = ['ollama', 'anthropic', 'openai', 'google', 'groq'] as const;
export const CLOUD_PROVIDERS = ['anthropic', 'openai', 'google', 'groq'] as const;
export const EFFORTS = ['low', 'medium', 'high'] as const;
/** Idioma de la UI: 'auto' sigue el idioma del sistema. */
export const LANGUAGE_SETTINGS = ['auto', 'en', 'es'] as const;

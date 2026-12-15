import type { LanguageSetting } from './ipc';

export type Language = 'en' | 'es';

/** Primer idioma preferido del sistema: cualquier `es` / `es-*` es español, el resto inglés. */
export function resolveLanguage(
  setting: LanguageSetting,
  systemLanguages: readonly string[],
): Language {
  if (setting !== 'auto') return setting;
  const [preferred] = systemLanguages;
  return preferred !== undefined && /^es(?:[-_]|$)/i.test(preferred) ? 'es' : 'en';
}

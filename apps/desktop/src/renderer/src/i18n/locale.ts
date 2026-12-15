import type { LanguageSetting } from '../../../shared/ipc';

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

/** Idiomas del sistema según el navegador embebido (vacío fuera de un navegador). */
export function systemLanguages(): readonly string[] {
  if (typeof navigator === 'undefined') return [];
  return navigator.languages.length > 0 ? navigator.languages : [navigator.language];
}

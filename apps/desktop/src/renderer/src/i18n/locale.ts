export { resolveLanguage, type Language } from '../../../shared/locale';

/** Idiomas del sistema según el navegador embebido (vacío fuera de un navegador). */
export function systemLanguages(): readonly string[] {
  if (typeof navigator === 'undefined') return [];
  return navigator.languages.length > 0 ? navigator.languages : [navigator.language];
}

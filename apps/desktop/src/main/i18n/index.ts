import type { Language } from '../../shared/locale';
import { en } from './en';
import { es, type MainMessageKey } from './es';

export type { MainMessageKey };
export type MainTranslate = (
  key: MainMessageKey,
  params?: Record<string, string | number>,
) => string;

const CATALOGS: Record<Language, Record<MainMessageKey, string>> = { en, es };

export function createMainTranslate(language: Language): MainTranslate {
  const catalog = CATALOGS[language];
  return (key, params) =>
    params === undefined
      ? catalog[key]
      : catalog[key].replace(/\{(\w+)\}/g, (whole, name: string) =>
          name in params ? String(params[name]) : whole,
        );
}

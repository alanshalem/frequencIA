import { en } from './en';
import { es, type MessageKey } from './es';
import type { Language } from './locale';

export type { MessageKey };
export type MessageParams = Record<string, string | number>;

/** Base de un plural: existe `base.one` y `base.other` en los catálogos. */
export type PluralBase = MessageKey extends infer K
  ? K extends `${infer Base}.one`
    ? Base
    : never
  : never;

export interface Translate {
  (key: MessageKey, params?: MessageParams): string;
  /** Elige `base.one` o `base.other` según `count` y reemplaza {count}. */
  plural(base: PluralBase, count: number, params?: MessageParams): string;
  readonly language: Language;
  /** Tag BCP 47 para `Intl`. */
  readonly locale: string;
}

const CATALOGS: Record<Language, Record<MessageKey, string>> = { en, es };

const fill = (text: string, params: MessageParams | undefined): string =>
  params === undefined
    ? text
    : text.replace(/\{(\w+)\}/g, (whole, name: string) =>
        name in params ? String(params[name]) : whole,
      );

export function createTranslate(language: Language): Translate {
  const catalog = CATALOGS[language];
  const t = (key: MessageKey, params?: MessageParams): string => fill(catalog[key], params);
  return Object.assign(t, {
    plural: (base: PluralBase, count: number, params?: MessageParams): string =>
      t(`${base}.${count === 1 ? 'one' : 'other'}`, { count, ...params }),
    language,
    locale: language,
  });
}

export function hasMessage(key: string): key is MessageKey {
  return key in es;
}

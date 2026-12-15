import { describe, expect, it } from 'vitest';

import { en } from './en';
import { es } from './es';

const placeholders = (text: string): string[] =>
  [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? '').sort();

describe('main message catalogs', () => {
  it('have identical keys in es and en', () => {
    const esKeys = Object.keys(es).sort();
    const enKeys = Object.keys(en).sort();
    expect(enKeys.filter((key) => !esKeys.includes(key))).toEqual([]);
    expect(esKeys.filter((key) => !enKeys.includes(key))).toEqual([]);
  });

  it('use the same {placeholders} in both languages', () => {
    for (const key of Object.keys(es) as (keyof typeof es)[]) {
      expect({ key, params: placeholders(en[key]) }).toEqual({
        key,
        params: placeholders(es[key]),
      });
    }
  });

  it('have no empty messages', () => {
    for (const catalog of [es, en]) {
      for (const [key, value] of Object.entries(catalog)) {
        expect({ key, empty: value.trim() === '' }).toEqual({ key, empty: false });
      }
    }
  });
});

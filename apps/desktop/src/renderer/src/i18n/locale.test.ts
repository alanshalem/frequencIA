import { describe, expect, it } from 'vitest';

import { resolveLanguage } from './locale';

describe('resolveLanguage', () => {
  it('maps es-AR to es', () => {
    expect(resolveLanguage('auto', ['es-AR', 'en-US'])).toBe('es');
  });

  it('maps a bare es to es', () => {
    expect(resolveLanguage('auto', ['es'])).toBe('es');
  });

  it('maps any es-* locale to es regardless of case', () => {
    expect(resolveLanguage('auto', ['es-MX'])).toBe('es');
    expect(resolveLanguage('auto', ['ES-es'])).toBe('es');
  });

  it('maps en-US to en', () => {
    expect(resolveLanguage('auto', ['en-US'])).toBe('en');
  });

  it('maps an unsupported language like fr-FR to en', () => {
    expect(resolveLanguage('auto', ['fr-FR'])).toBe('en');
  });

  it('uses the first preferred language only', () => {
    expect(resolveLanguage('auto', ['fr-FR', 'es-AR'])).toBe('en');
  });

  it('falls back to en without any system language', () => {
    expect(resolveLanguage('auto', [])).toBe('en');
  });

  it('does not mistake other languages that start with es (est, es-less)', () => {
    expect(resolveLanguage('auto', ['et-EE'])).toBe('en');
    expect(resolveLanguage('auto', ['est'])).toBe('en');
  });

  it('lets an explicit choice win over the system language', () => {
    expect(resolveLanguage('en', ['es-AR'])).toBe('en');
    expect(resolveLanguage('es', ['en-US'])).toBe('es');
  });
});

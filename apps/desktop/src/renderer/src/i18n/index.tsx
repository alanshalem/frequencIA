import { createContext, useContext, useMemo, type ReactNode } from 'react';

import type { Language } from './locale';
import { createTranslate, type Translate } from './translate';

export { resolveLanguage, systemLanguages, type Language } from './locale';
export { createTranslate, hasMessage, type MessageKey, type Translate } from './translate';

// Sin proveedor (por ejemplo, en tests de un componente suelto) se usa español.
const I18nContext = createContext<Translate>(createTranslate('es'));

export function I18nProvider({ language, children }: { language: Language; children: ReactNode }) {
  const t = useMemo(() => createTranslate(language), [language]);
  return <I18nContext value={t}>{children}</I18nContext>;
}

export function useT(): Translate {
  return useContext(I18nContext);
}

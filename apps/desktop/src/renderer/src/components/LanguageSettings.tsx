import { LANGUAGE_SETTINGS } from '../../../shared/constants';
import type { LanguageSetting } from '../../../shared/ipc';
import { useT, type MessageKey } from '../i18n';
import { useApp } from '../state/store';

const OPTIONS: Record<LanguageSetting, MessageKey> = {
  auto: 'settings.languageAuto',
  es: 'settings.languageEs',
  en: 'settings.languageEn',
};

/** Idioma de la interfaz: automático (el del sistema) o uno fijo. */
export function LanguageSettings() {
  const t = useT();
  const language = useApp((state) => state.settings?.language ?? 'auto');
  const updateSettings = useApp((state) => state.updateSettings);

  return (
    <label className="mb-5 grid gap-1 text-sm">
      <span className="font-condensed font-semibold">{t('settings.language')}</span>
      <select
        value={language}
        onChange={(event) => {
          const next = LANGUAGE_SETTINGS.find((option) => option === event.target.value);
          if (next !== undefined) void updateSettings({ language: next });
        }}
        className="rounded-[3px] border border-line bg-graphite px-2 py-1.5 focus:border-amber focus:outline-none"
      >
        {LANGUAGE_SETTINGS.map((option) => (
          <option key={option} value={option}>
            {t(OPTIONS[option])}
          </option>
        ))}
      </select>
    </label>
  );
}

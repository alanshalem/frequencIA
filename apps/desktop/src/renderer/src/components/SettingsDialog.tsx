import { useEffect, useRef } from 'react';

import { useT } from '../i18n';
import { useApp } from '../state/store';
import { LanguageSettings } from './LanguageSettings';
import { McpSettings } from './McpSettings';
import { ModelSettings } from './ModelSettings';

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const updateSettings = useApp((state) => state.updateSettings);
  const t = useT();
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    panel.current?.focus();
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-10 grid place-items-center bg-graphite/80 p-6"
      onClick={onClose}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        tabIndex={-1}
        onClick={(event) => {
          event.stopPropagation();
        }}
        className="max-h-full w-full max-w-[38rem] overflow-y-auto rounded-[4px] border border-line bg-panel p-6"
      >
        <h2 id="settings-title" className="mb-5 font-condensed text-2xl font-semibold">
          {t('settings.title')}
        </h2>
        <LanguageSettings />
        <ModelSettings />
        <McpSettings />
        <div className="mt-6 flex items-center gap-3 border-t border-line pt-4">
          <button
            type="button"
            onClick={() => {
              void updateSettings({ onboardingDone: false });
              onClose();
            }}
            className="text-sm text-muted underline hover:text-paper"
          >
            {t('settings.reconfigure')}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="ml-auto rounded-[3px] border border-line px-4 py-1.5 text-sm hover:bg-raised"
          >
            {t('settings.close')}
          </button>
        </div>
      </div>
    </div>
  );
}

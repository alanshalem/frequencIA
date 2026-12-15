import { useEffect } from 'react';

import { I18nProvider, resolveLanguage, systemLanguages, useT } from './i18n';

import { ChatView } from './components/ChatView';
import { LibraryView } from './components/LibraryView';
import { Onboarding } from './components/Onboarding';
import { QuickLoopView } from './components/QuickLoopView';
import { SessionPanel } from './components/SessionPanel';
import { SettingsDialog } from './components/SettingsDialog';
import { Sidebar } from './components/Sidebar';
import { call } from './api';
import { useApp } from './state/store';

/** Idioma de la UI: el elegido en Ajustes o, en automático, el del sistema. */
export function App() {
  const setting = useApp((state) => state.settings?.language ?? 'auto');
  const language = resolveLanguage(setting, systemLanguages());
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);
  return (
    <I18nProvider language={language}>
      <AppShell />
    </I18nProvider>
  );
}

function AppShell() {
  const t = useT();
  const state = useApp();
  const { bootstrap, receiveChat, receiveLive, receiveLibrary } = state;

  useEffect(() => {
    void bootstrap();
    const offChat = window.frequencia.onChatEvent(receiveChat);
    const offLive = window.frequencia.onLiveStatus(receiveLive);
    const offLibrary = window.frequencia.onLibraryState(receiveLibrary);
    return () => {
      offChat();
      offLive();
      offLibrary();
    };
  }, [bootstrap, receiveChat, receiveLive, receiveLibrary]);

  if (!state.ready || state.settings === null) {
    return <p className="grid h-full place-items-center text-muted">{t('app.opening')}</p>;
  }

  const notice = state.notice !== null && (
    <div
      role="status"
      className="fixed bottom-24 left-1/2 z-20 flex max-w-[36rem] -translate-x-1/2 items-start gap-3 rounded-[3px] border border-line bg-raised px-4 py-2 text-sm shadow-lg"
    >
      <span>{state.notice}</span>
      <button
        type="button"
        onClick={() => {
          state.showNotice(null);
        }}
        className="text-muted hover:text-paper"
        aria-label={t('app.closeNotice')}
      >
        ✕
      </button>
    </div>
  );

  if (!state.settings.onboardingDone) {
    return (
      <>
        <Onboarding />
        {notice}
      </>
    );
  }

  const busy = state.current?.busy ?? false;
  const trackColors = state.live.session?.tracks.map((track) => track.color) ?? [];

  return (
    <div className="grid h-full grid-cols-[14rem_minmax(0,1fr)_17rem]">
      <div className="flex min-h-0 flex-col border-r border-line bg-panel/50">
        <Sidebar
          view={state.view}
          onView={state.setView}
          conversations={state.conversations}
          currentId={state.current?.id ?? null}
          busy={busy}
          onNew={() => void state.newConversation()}
          onOpen={(id) => void state.openConversation(id)}
          onOpenSettings={() => {
            state.setSettingsOpen(true);
          }}
        />
      </div>
      {state.view === 'library' && <LibraryView library={state.library} />}
      {state.view === 'quickloop' && (
        <QuickLoopView
          tempo={state.live.session?.tempo ?? null}
          connected={state.live.connected}
          librarySize={state.library?.total ?? 0}
          onError={state.showNotice}
        />
      )}
      {state.view === 'chat' && (
        <ChatView
          transcript={state.current?.transcript ?? []}
          busy={busy}
          trackColors={trackColors}
          planFirst={state.settings.planFirst}
          modelLabel={state.settings.modelId}
          onSend={(text) => void state.send(text)}
          onStop={() => void state.stop()}
          onDecide={(approvalId, approved) => void state.approve(approvalId, approved)}
          onTogglePlanFirst={(planFirst) => void state.updateSettings({ planFirst })}
          onOpenSettings={() => {
            state.setSettingsOpen(true);
          }}
        />
      )}
      <div className="flex min-h-0 flex-col border-l border-line bg-panel/50">
        <SessionPanel
          live={state.live}
          onRetry={() => void call('live:connect').then(receiveLive)}
          onUndo={() => void state.undo(t)}
        />
      </div>
      {state.settingsOpen && (
        <SettingsDialog
          onClose={() => {
            state.setSettingsOpen(false);
          }}
        />
      )}
      {notice}
    </div>
  );
}

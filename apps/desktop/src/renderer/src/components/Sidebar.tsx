import type { ConversationSummary } from '@frequencia/agent';
import { useMemo } from 'react';

import { useT, type MessageKey } from '../i18n';
import type { View } from '../state/store';

const VIEWS: { value: View; label: MessageKey }[] = [
  { value: 'chat', label: 'sidebar.chat' },
  { value: 'library', label: 'sidebar.library' },
  { value: 'quickloop', label: 'sidebar.quickloop' },
];

interface SidebarProps {
  view: View;
  onView: (view: View) => void;
  conversations: ConversationSummary[];
  currentId: string | null;
  busy: boolean;
  onNew: () => void;
  onOpen: (id: string) => void;
  onOpenSettings: () => void;
}

export function Sidebar({
  view,
  onView,
  conversations,
  currentId,
  busy,
  onNew,
  onOpen,
  onOpenSettings,
}: SidebarProps) {
  const t = useT();
  const dateFormat = useMemo(
    () =>
      new Intl.DateTimeFormat(t.locale, {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      }),
    [t.locale],
  );
  return (
    <nav aria-label={t('sidebar.sections')} className="flex min-h-0 flex-1 flex-col">
      <p className="px-4 pt-4 pb-3 font-condensed text-2xl font-semibold tracking-tight">
        frequencIA
      </p>
      <ul className="flex flex-col gap-0.5 border-b border-line px-2 pb-3">
        {VIEWS.map((item) => (
          <li key={item.value}>
            <button
              type="button"
              aria-current={view === item.value ? 'page' : undefined}
              onClick={() => {
                onView(item.value);
              }}
              className={`w-full rounded-[3px] border-l-2 px-2 py-1 text-left text-sm ${view === item.value ? 'border-amber bg-raised text-paper' : 'border-transparent text-muted hover:text-paper'}`}
            >
              {t(item.label)}
            </button>
          </li>
        ))}
      </ul>
      {view === 'chat' && (
        <>
          <div className="px-3 pt-3 pb-3">
            <button
              type="button"
              onClick={() => {
                onView('chat');
                onNew();
              }}
              disabled={busy}
              className="w-full rounded-[3px] border border-line px-3 py-1.5 text-left text-sm hover:bg-raised disabled:opacity-50"
            >
              {t('sidebar.newConversation')}
            </button>
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto px-2">
            {conversations.map((conversation) => {
              const active = conversation.id === currentId;
              return (
                <li key={conversation.id}>
                  <button
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    disabled={busy && !active}
                    onClick={() => {
                      onView('chat');
                      onOpen(conversation.id);
                    }}
                    className={`w-full rounded-[3px] px-2 py-1.5 text-left hover:bg-raised disabled:opacity-50 ${active ? 'bg-raised' : ''}`}
                  >
                    <span className="block truncate text-sm">{conversation.title}</span>
                    <span className="tabular block text-xs text-muted">
                      {dateFormat.format(new Date(conversation.updatedAt))}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <div className="mt-auto border-t border-line p-3">
        <button
          type="button"
          onClick={onOpenSettings}
          className="w-full rounded-[3px] px-2 py-1.5 text-left text-sm text-muted hover:bg-raised hover:text-paper"
        >
          {t('sidebar.settings')}
        </button>
      </div>
    </nav>
  );
}

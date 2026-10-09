import type { ConversationSummary } from '@frequencia/agent';

interface SidebarProps {
  conversations: ConversationSummary[];
  currentId: string | null;
  busy: boolean;
  onNew: () => void;
  onOpen: (id: string) => void;
  onOpenSettings: () => void;
}

const dateFormat = new Intl.DateTimeFormat('es', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

export function Sidebar({
  conversations,
  currentId,
  busy,
  onNew,
  onOpen,
  onOpenSettings,
}: SidebarProps) {
  return (
    <nav aria-label="Conversaciones" className="flex min-h-0 flex-1 flex-col">
      <p className="px-4 pt-4 pb-3 font-condensed text-2xl font-semibold tracking-tight">
        frequencIA
      </p>
      <div className="px-3 pb-3">
        <button
          type="button"
          onClick={onNew}
          disabled={busy}
          className="w-full rounded-[3px] border border-line px-3 py-1.5 text-left text-sm hover:bg-raised disabled:opacity-50"
        >
          Nueva conversación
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
      <div className="border-t border-line p-3">
        <button
          type="button"
          onClick={onOpenSettings}
          className="w-full rounded-[3px] px-2 py-1.5 text-left text-sm text-muted hover:bg-raised hover:text-paper"
        >
          Ajustes
        </button>
      </div>
    </nav>
  );
}

import type { ConversationSummary } from '@frequencia/agent';
import { create } from 'zustand';

import type {
  ChatEventMessage,
  KeyStatus,
  LibraryState,
  LiveStatus,
  Settings,
  TranscriptItem,
} from '../../../shared/ipc';
import { call } from '../api';
import type { Translate } from '../i18n';
import { applyChatEvent, resolveApproval } from './transcript';

export type View = 'chat' | 'library' | 'quickloop';

interface Conversation {
  id: string;
  transcript: TranscriptItem[];
  busy: boolean;
}

export interface AppState {
  ready: boolean;
  settings: Settings | null;
  keys: KeyStatus;
  canStoreKeys: boolean;
  live: LiveStatus;
  conversations: ConversationSummary[];
  current: Conversation | null;
  settingsOpen: boolean;
  notice: string | null;
  view: View;
  library: LibraryState | null;

  bootstrap: () => Promise<void>;
  updateSettings: (patch: Partial<Settings>) => Promise<void>;
  setKeys: (keys: KeyStatus) => void;
  setSettingsOpen: (open: boolean) => void;
  newConversation: () => Promise<void>;
  openConversation: (id: string) => Promise<void>;
  send: (text: string) => Promise<void>;
  stop: () => Promise<void>;
  approve: (approvalId: string, approved: boolean) => Promise<void>;
  undo: (t: Translate) => Promise<void>;
  receiveChat: (message: ChatEventMessage) => void;
  receiveLive: (status: LiveStatus) => void;
  receiveLibrary: (state: LibraryState) => void;
  setView: (view: View) => void;
  showNotice: (message: string | null) => void;
}

const NO_KEYS: KeyStatus = { anthropic: false, openai: false, google: false, groq: false };

/** Corre una acción y muestra su error como aviso, sin romper la UI. */
async function attempt(
  set: (state: Partial<AppState>) => void,
  action: () => Promise<void>,
): Promise<void> {
  try {
    await action();
  } catch (error) {
    set({ notice: (error as Error).message });
  }
}

export const useApp = create<AppState>()((set, get) => ({
  ready: false,
  settings: null,
  keys: NO_KEYS,
  canStoreKeys: true,
  live: { connected: false, hello: null, session: null, error: null },
  conversations: [],
  current: null,
  settingsOpen: false,
  notice: null,
  view: 'chat',
  library: null,

  bootstrap: () =>
    attempt(set, async () => {
      const boot = await call('app:bootstrap');
      const [conversations, library] = await Promise.all([
        call('chat:list'),
        call('library:state'),
      ]);
      set({ ...boot, conversations, library, ready: true });
      const [latest] = conversations;
      if (latest !== undefined) await get().openConversation(latest.id);
    }),

  updateSettings: (patch) =>
    attempt(set, async () => {
      set({ settings: await call('settings:update', patch) });
    }),

  setKeys: (keys) => {
    set({ keys });
  },

  setSettingsOpen: (open) => {
    set({ settingsOpen: open });
  },

  newConversation: () =>
    attempt(set, async () => {
      set({ current: await call('chat:new') });
    }),

  openConversation: (id) =>
    attempt(set, async () => {
      set({ current: await call('chat:open', { id }) });
    }),

  send: (text) =>
    attempt(set, async () => {
      let current = get().current;
      if (current === null) {
        current = await call('chat:new');
        set({ current });
      }
      set({ current: { ...current, busy: true } });
      try {
        await call('chat:send', { id: current.id, text });
      } catch (error) {
        set({ current: { ...current, busy: false } });
        throw error;
      }
    }),

  stop: () =>
    attempt(set, async () => {
      const current = get().current;
      if (current !== null) await call('chat:stop', { id: current.id });
    }),

  approve: (approvalId, approved) =>
    attempt(set, async () => {
      const current = get().current;
      if (current === null) return;
      set({
        current: {
          ...current,
          busy: true,
          transcript: resolveApproval(current.transcript, approvalId, approved),
        },
      });
      await call('chat:approve', { id: current.id, decisions: [{ approvalId, approved }] });
    }),

  undo: (t) =>
    attempt(set, async () => {
      const { undone } = await call('live:undo');
      set({ notice: undone ? t('app.undone') : t('app.nothingToUndo') });
    }),

  receiveChat: ({ conversationId, event }) => {
    const current = get().current;
    if (event.type === 'turn-end') {
      void call('chat:list').then((conversations) => {
        set({ conversations });
      });
    }
    if (current?.id !== conversationId) return;
    set({
      current: {
        ...current,
        busy: event.type === 'turn-end' ? false : current.busy,
        transcript: applyChatEvent(current.transcript, event),
      },
    });
  },

  receiveLive: (status) => {
    set({ live: status });
  },

  receiveLibrary: (library) => {
    set({ library });
  },

  setView: (view) => {
    set({ view });
  },

  showNotice: (message) => {
    set({ notice: message });
  },
}));

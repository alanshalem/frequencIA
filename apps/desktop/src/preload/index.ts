import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';

import { EVENT_CHANNELS } from '../shared/channels';
import type { FrequenciaApi } from '../shared/ipc';

// API mínima: un invoke genérico (main valida cada canal con zod) y dos suscripciones.
// Sin acceso a Node ni a ipcRenderer desde el renderer.

// `never` acepta cualquier listener tipado; el payload lo arma main con el tipo del canal.
function subscribe(channel: string, listener: (payload: never) => void): () => void {
  const handler = (_event: IpcRendererEvent, payload: unknown): void => {
    listener(payload as never);
  };
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.removeListener(channel, handler);
  };
}

const api: FrequenciaApi = {
  invoke: (channel, ...input) => ipcRenderer.invoke(channel, ...input) as never,
  onChatEvent: (listener) => subscribe(EVENT_CHANNELS.chat, listener),
  onLiveStatus: (listener) => subscribe(EVENT_CHANNELS.live, listener),
  onLibraryState: (listener) => subscribe(EVENT_CHANNELS.library, listener),
};

contextBridge.exposeInMainWorld('frequencia', api);

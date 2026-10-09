import { join, resolve } from 'node:path';

import { FileConversationStore } from '@frequencia/agent';
// Vite incluye el prompt en el bundle (en dev, core lo lee del disco).
import producerPrompt from '@frequencia/core/prompts/producer.md?raw';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  safeStorage,
  session,
  shell,
  type IpcMainInvokeEvent,
} from 'electron';

import { EVENT_CHANNELS } from '../shared/channels';
import { registerIpc } from './ipc';
import { ChatService } from './services/chat';
import { detectLibrary, installScript, normalizeLibraryChoice } from './services/library';
import { LiveService } from './services/live';
import { mcpSetup } from './services/mcp';
import { listModels, resolveModel, testModel } from './services/models';
import { SettingsStore, type Cipher } from './services/settings-store';

const RENDERER_URL = process.env.ELECTRON_RENDERER_URL;

// Carpeta de datos aislada para pruebas end-to-end (no toca los ajustes reales del usuario).
const isolatedUserData = process.env.FREQUENCIA_USER_DATA;
if (isolatedUserData !== undefined && isolatedUserData !== '') {
  app.setPath('userData', isolatedUserData);
}
let mainWindow: BrowserWindow | null = null;

const electronCipher: Cipher = {
  available: () => safeStorage.isEncryptionAvailable(),
  encrypt: (plain) => safeStorage.encryptString(plain).toString('base64'),
  decrypt: (encrypted) => safeStorage.decryptString(Buffer.from(encrypted, 'base64')),
};

/** El Remote Script y los schemas: del repo en desarrollo, de resources en la app instalada. */
function scriptSources(): { sourceDir: string; schemasDir: string } {
  const root = app.isPackaged ? process.resourcesPath : resolve(app.getAppPath(), '../..');
  return {
    sourceDir: join(root, 'remote-script', 'FrequencIA'),
    schemasDir: join(root, 'protocol', 'schemas', 'commands'),
  };
}

function isAppUrl(url: string): boolean {
  return RENDERER_URL === undefined ? url.startsWith('file://') : url.startsWith(RENDERER_URL);
}

function isTrustedSender(event: IpcMainInvokeEvent): boolean {
  return isAppUrl(event.senderFrame?.url ?? '');
}

function send(channel: string, payload: unknown): void {
  if (mainWindow !== null && !mainWindow.isDestroyed())
    mainWindow.webContents.send(channel, payload);
}

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 980,
    minHeight: 640,
    show: false,
    title: 'frequencIA',
    backgroundColor: '#23262B',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  window.once('ready-to-show', () => {
    window.show();
  });
  // Links externos (por ejemplo, la descarga de Ollama): al navegador, nunca en la app.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) event.preventDefault();
  });
  if (RENDERER_URL === undefined)
    void window.loadFile(join(import.meta.dirname, '../renderer/index.html'));
  else void window.loadURL(RENDERER_URL);
  return window;
}

function start(): void {
  // Sin cámara, micrófono, notificaciones, etc.
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => {
    callback(false);
  });

  const settings = new SettingsStore(
    join(app.getPath('userData'), 'settings.json'),
    electronCipher,
  );
  const live = new LiveService({
    userLibrary: () => settings.settings.userLibrary,
    emit: (status) => {
      send(EVENT_CHANNELS.live, status);
    },
  });
  // En la app instalada process.execPath es frequencIA.exe; en desarrollo, electron.exe.
  const mcp = mcpSetup(process.execPath, join(import.meta.dirname, 'mcp.js'));
  const currentModel = () =>
    resolveModel(settings.settings, (provider) => settings.apiKey(provider));
  const chat = new ChatService({
    store: new FileConversationStore(join(app.getPath('userData'), 'conversations')),
    prompt: producerPrompt,
    gateway: () => live.gateway(),
    model: currentModel,
    planFirst: () => settings.settings.planFirst,
    emit: (message) => {
      send(EVENT_CHANNELS.chat, message);
    },
    onSetChanged: () => void live.refresh(),
  });

  registerIpc(
    {
      'app:bootstrap': () => ({
        settings: settings.settings,
        keys: settings.keyStatus(),
        canStoreKeys: settings.canStoreKeys,
      }),
      'settings:update': (patch) => {
        const before = settings.settings.userLibrary;
        const updated = settings.update(patch);
        if (updated.userLibrary !== before) {
          live.reset();
          void live.refresh();
        }
        return updated;
      },
      'settings:set-api-key': ({ provider, key }) => settings.setApiKey(provider, key),
      'settings:clear-api-key': ({ provider }) => settings.clearApiKey(provider),
      'models:list': ({ provider }) => listModels(provider, settings.settings),
      'models:test': () => testModel(currentModel()),
      'library:detect': () => detectLibrary(),
      'library:choose': async () => {
        const options = {
          title: 'Elegí la User Library de Ableton',
          properties: ['openDirectory' as const],
        };
        const result =
          mainWindow === null
            ? await dialog.showOpenDialog(options)
            : await dialog.showOpenDialog(mainWindow, options);
        const [folder] = result.filePaths;
        return result.canceled || folder === undefined ? null : normalizeLibraryChoice(folder);
      },
      'script:install': async ({ userLibrary }) => {
        const installed = await installScript(userLibrary, scriptSources());
        settings.update({ userLibrary });
        live.reset();
        void live.refresh();
        return installed;
      },
      'live:connect': () => live.refresh(),
      'live:undo': async () => ({ undone: await live.undo() }),
      'chat:list': () => chat.list(),
      'chat:open': ({ id }) => chat.open(id),
      'chat:new': () => chat.create(),
      'chat:send': async ({ id, text }) => {
        await chat.send(id, text);
        return null;
      },
      'chat:approve': async ({ id, decisions }) => {
        await chat.approve(id, decisions);
        return null;
      },
      'chat:stop': ({ id }) => {
        chat.stop(id);
        return null;
      },
      'mcp:setup': () => mcp,
      // El portapapeles lo escribe main: el renderer no tiene permisos.
      'mcp:copy': async (format) => {
        await clipboard.writeText(mcp[format]);
        return null;
      },
    },
    isTrustedSender,
  );

  mainWindow = createWindow();
  live.start();

  app.on('before-quit', () => {
    chat.stopAll();
    live.stop();
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow === null) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  app.on('window-all-closed', () => {
    app.quit();
  });
  void app.whenReady().then(start);
}

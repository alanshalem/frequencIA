import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { FileConversationStore } from '@frequencia/agent';
// Vite incluye el prompt en el bundle (en dev, core lo lee del disco).
import { FileReportStore } from '@frequencia/core';
import producerPrompt from '@frequencia/core/prompts/producer.md?raw';
import { CliAudioAnalyzer, ProbeListener } from '@frequencia/audio-analysis';
import { aiffToWav } from '@frequencia/sample-library';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  net,
  protocol,
  safeStorage,
  session,
  shell,
  type IpcMainInvokeEvent,
} from 'electron';

import type { LanguageSetting } from '../shared/ipc';
import { EVENT_CHANNELS, SAMPLE_SCHEME } from '../shared/channels';
import { resolveLanguage, type Language } from '../shared/locale';
import { createMainTranslate } from './i18n';
import { registerIpc } from './ipc';
import { ChatService } from './services/chat';
import { detectLibrary, installScript, normalizeLibraryChoice } from './services/library';
import { LiveService } from './services/live';
import { mcpSetup } from './services/mcp';
import { QuickLoopService } from './services/quick-loop';
import { LibraryService } from './services/samples';
import { listModels, resolveModel, resolveRoles, testModel } from './services/models';
import { SettingsStore, type Cipher } from './services/settings-store';

const RENDERER_URL = process.env.ELECTRON_RENDERER_URL;

// Carpeta de datos aislada para pruebas end-to-end (no toca los ajustes reales del usuario).
const isolatedUserData = process.env.FREQUENCIA_USER_DATA;
if (isolatedUserData !== undefined && isolatedUserData !== '') {
  app.setPath('userData', isolatedUserData);
}
let mainWindow: BrowserWindow | null = null;

// Tiene que registrarse antes de `ready`: el renderer escucha samples con <audio src="frequencia-sample://ID">.
protocol.registerSchemesAsPrivileged([
  { scheme: SAMPLE_SCHEME, privileges: { stream: true, supportFetchAPI: true } },
]);

const electronCipher: Cipher = {
  available: () => safeStorage.isEncryptionAvailable(),
  encrypt: (plain) => safeStorage.encryptString(plain).toString('base64'),
  decrypt: (encrypted) => safeStorage.decryptString(Buffer.from(encrypted, 'base64')),
};

/** El Remote Script y los schemas: del repo en desarrollo, de resources en la app instalada. */
function scriptSources(): { sourceDir: string; schemasDir: string; amxdPath: string } {
  const root = app.isPackaged ? process.resourcesPath : resolve(app.getAppPath(), '../..');
  return {
    sourceDir: join(root, 'remote-script', 'FrequencIA'),
    schemasDir: join(root, 'protocol', 'schemas', 'commands'),
    amxdPath: join(root, 'm4l', 'probe', 'FrequencIA Probe.amxd'),
  };
}

/** Idioma efectivo: el de Ajustes o, en automático, el del sistema (es-* → es, resto en). */
function currentLanguage(setting: LanguageSetting): Language {
  const preferred = app.getPreferredSystemLanguages();
  return resolveLanguage(setting, preferred.length > 0 ? preferred : [app.getLocale()]);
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
    () => language(),
  );
  const language = (): Language => currentLanguage(settings.settings.language);
  const live = new LiveService({
    userLibrary: () => settings.settings.userLibrary,
    emit: (status) => {
      send(EVENT_CHANNELS.live, status);
    },
  });
  // En la app instalada process.execPath es frequencIA.exe; en desarrollo, electron.exe.
  const mcp = mcpSetup(process.execPath, join(import.meta.dirname, 'mcp.js'));
  const library = new LibraryService({
    databasePath: join(app.getPath('userData'), 'samples.db'),
    language,
    emit: (state) => {
      send(EVENT_CHANNELS.library, state);
    },
  });
  // Solo sirve archivos que están en el índice (por id), nunca una ruta arbitraria.
  protocol.handle(SAMPLE_SCHEME, async (request) => {
    const id = Number(new URL(request.url).host);
    const sample = Number.isInteger(id) ? await library.repository.get(id) : null;
    if (sample === null) return new Response('not found', { status: 404 });
    if (/\.aiff?$/i.test(sample.path)) {
      // Chromium no reproduce AIFF: se convierte a WAV en memoria (es el mismo PCM).
      const wav = aiffToWav(await readFile(sample.path));
      if (wav !== null) {
        return new Response(new Uint8Array(wav), { headers: { 'content-type': 'audio/wav' } });
      }
    }
    return net.fetch(pathToFileURL(sample.path).toString(), { headers: request.headers });
  });
  const quickLoop = new QuickLoopService({
    gateway: () => live.gateway(),
    samples: () => library.repository.all(),
    capabilities: () => live.status.hello?.capabilities ?? [],
    onSetChanged: () => void live.refresh(),
    language,
  });
  const currentModel = () =>
    resolveModel(settings.settings, (provider) => settings.apiKey(provider), language());
  const currentRoles = () =>
    resolveRoles(settings.settings, (provider) => settings.apiKey(provider), language());
  const probe = new ProbeListener();
  const chat = new ChatService({
    store: new FileConversationStore(join(app.getPath('userData'), 'conversations')),
    prompt: producerPrompt,
    samples: () => library.repository,
    // Empaquetada: el proyecto Python va en resources (electron-builder extraResources).
    audio: new CliAudioAnalyzer(
      app.isPackaged ? { projectDir: join(process.resourcesPath, 'audio-analysis') } : {},
    ),
    reports: new FileReportStore(join(app.getPath('userData'), 'reports')),
    probe,
    gateway: () => live.gateway(),
    model: currentModel,
    roles: currentRoles,
    planFirst: () => settings.settings.planFirst,
    language,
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
      'models:list': ({ provider }) =>
        listModels(provider, settings.settings, undefined, language()),
      'models:test': () => testModel(currentModel(), language()),
      'library:detect': () => detectLibrary(),
      'library:choose': async () => {
        const options = {
          title: createMainTranslate(language())('dialog.chooseUserLibrary'),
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
      'library:state': () => library.state(),
      'library:add-folder': async () => {
        const options = {
          title: createMainTranslate(language())('dialog.chooseSamplesFolder'),
          properties: ['openDirectory' as const],
        };
        const result =
          mainWindow === null
            ? await dialog.showOpenDialog(options)
            : await dialog.showOpenDialog(mainWindow, options);
        const [folder] = result.filePaths;
        return result.canceled || folder === undefined
          ? library.state()
          : library.addFolder(folder);
      },
      'library:remove-folder': ({ path }) => library.removeFolder(path),
      'library:reindex': () => {
        library.reindex();
        return null;
      },
      'library:search': (query) => library.search(query),
      'quickloop:generate': (request) => quickLoop.generate(request),
      'quickloop:play': async () => {
        await quickLoop.play();
        return null;
      },
      'quickloop:stop': async () => {
        await quickLoop.stop();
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
    language,
  );

  mainWindow = createWindow();
  live.start();

  app.on('before-quit', () => {
    chat.stopAll();
    live.stop();
    library.close();
    void probe.close();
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

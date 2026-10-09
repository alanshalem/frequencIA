/**
 * Las pruebas "manuales" de la Fase 6, automatizadas contra la app y Live reales (no corre en
 * CI): agregar y quitar carpetas en la Librería, pedirle samples al chat (Groq), un Drum Rack
 * con un groove en el Arrangement, y que Claude Code lea el mismo índice por MCP con la app
 * abierta.
 *
 *   pnpm --filter @frequencia/desktop e2e:library [--claude] [--ollama]
 *
 * --ollama usa gpt-oss:20b local en vez de Groq (sin límites de tokens, más lento).
 *
 * El diálogo nativo de carpetas no se puede manejar: se reemplaza en main por uno que
 * devuelve la carpeta elegida. Al final borra los tracks que creó y vuelve el tempo.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { AbletonClient, resolveConnectionOptions } from '@frequencia/ableton-bridge';
import { _electron as electron, type Page } from 'playwright';

import { markTestWindow } from './mark-window.js';

const APP_DIR = resolve(import.meta.dirname, '..');
const DOTENV = resolve(APP_DIR, '../../.env');
const SHOTS = process.env.E2E_SHOTS ?? join(tmpdir(), 'frequencia-e2e');
const LIBRARY = 'C:/ProgramData/Ableton/Live 12 Suite/Resources/Core Library/Samples';
const WITH_CLAUDE = process.argv.includes('--claude');
const OLLAMA = process.argv.includes('--ollama');

if (existsSync(DOTENV)) process.loadEnvFile(DOTENV);
const groqKey = process.env.GROQ_API_KEY ?? '';
if (!OLLAMA && groqKey === '') throw new Error('Falta GROQ_API_KEY en el .env');
if (!existsSync(LIBRARY)) throw new Error(`No existe ${LIBRARY}`);
mkdirSync(SHOTS, { recursive: true });

function step(title: string): void {
  console.log(`▸ ${title}`);
}

function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
  console.log(`  captura: ${name}.png`);
}

/** WAV de silencio (para una carpeta chica que se agrega y se quita). */
function wav(path: string): void {
  const data = 22050 * 2;
  const buffer = Buffer.alloc(44 + data);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + data, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(44100, 24);
  buffer.writeUInt32LE(88200, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(data, 40);
  writeFileSync(path, buffer);
}

const userData = mkdtempSync(join(tmpdir(), 'frequencia-userdata-'));
writeFileSync(
  join(userData, 'settings.json'),
  JSON.stringify({
    settings: {
      provider: OLLAMA ? 'ollama' : 'groq',
      modelId: OLLAMA ? 'gpt-oss:20b' : 'openai/gpt-oss-120b',
      effort: 'low',
      ollamaUrl: 'http://localhost:11434',
      ollamaContext: 16384,
      planFirst: false,
      userLibrary: null,
      onboardingDone: true,
    },
    apiKeys: {},
  }),
);
const small = mkdtempSync(join(tmpdir(), 'frequencia-small-'));
wav(join(small, 'Test Kick.wav'));
wav(join(small, 'Test Snare.wav'));

const live = new AbletonClient(await resolveConnectionOptions());
const before = await live.call('get_session_info', {});
const app = await electron.launch({
  args: [join(APP_DIR, 'out', 'main', 'index.js')],
  cwd: APP_DIR,
  env: { ...process.env, FREQUENCIA_USER_DATA: userData },
});
const page = await app.firstWindow();
await markTestWindow(page);
page.on('console', (message) => {
  if (message.type() === 'error') console.log(`  [renderer] ${message.text()}`);
});

const chooseFolder = (folder: string): Promise<void> =>
  app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
  }, folder);

const ask = async (request: string, cards: string[]): Promise<void> => {
  await page.getByLabel('Pedido').fill(request);
  await page.keyboard.press('Enter');
  for (const card of cards) {
    await page
      .getByRole('article', { name: `${card}: Hecho` })
      .first()
      .waitFor({ timeout: 600_000 });
  }
  await page.getByRole('button', { name: 'Enviar' }).waitFor({ timeout: 600_000 });
};

try {
  await page.getByRole('button', { name: 'Chat' }).waitFor();
  if (!OLLAMA) {
    step('Groq: API key por IPC (queda cifrada con safeStorage)');
    await page.evaluate(
      (key) => window.frequencia.invoke('settings:set-api-key', { provider: 'groq', key }),
      groqKey,
    );
  }

  step('Librería: agregar la Core Library y una carpeta chica');
  await page.getByRole('button', { name: 'Librería' }).click();
  await chooseFolder(LIBRARY);
  await page.getByRole('button', { name: 'Agregar carpeta' }).click();
  await page.getByText(/^\d{4} samples$/).waitFor({ timeout: 60_000 });
  await chooseFolder(small);
  await page.getByRole('button', { name: 'Agregar carpeta' }).click();
  await page.getByText('2 samples', { exact: true }).waitFor({ timeout: 30_000 });
  await shot(page, 'l1-carpetas');

  step('Librería: quitar la carpeta chica');
  const name = small.split(/[\\/]/).at(-1) ?? small;
  await page.getByRole('button', { name: `Quitar ${name}` }).click();
  await page
    .getByText('2 samples', { exact: true })
    .waitFor({ state: 'detached', timeout: 10_000 });

  step('Chat: "buscá un kick 808 en mi librería y cargalo en un track nuevo"');
  await page.getByRole('button', { name: 'Chat' }).click();
  await ask('Buscá un kick 808 en mi librería y cargalo en un track nuevo.', [
    'Buscar samples',
    'Cargar sample',
  ]);
  await shot(page, 'l2-kick-808');

  step('Chat: Drum Rack con samples de la librería + groove house en el Arrangement');
  await ask(
    'Armá un Drum Rack con un kick, un snare y un hihat de mi librería en un track MIDI nuevo ' +
      'llamado "E2E Kit", y escribí un groove house de 2 compases en el compás 1 del ' +
      'Arrangement de ese track.',
    ['Armar Drum Rack', 'Escribir batería'],
  );
  const kitIndex = (await live.call('get_session_info', {})).tracks.findIndex(
    (track) => track.name === 'E2E Kit',
  );
  const kit = (await live.call('get_session_info', {})).tracks[kitIndex];
  check(
    kit?.devices.some((device) => device.class_name === 'DrumGroupDevice') === true,
    `kit ${JSON.stringify(kit)}`,
  );
  const arranged = (await live.call('get_arrangement', {})).tracks[kitIndex]?.clips ?? [];
  check(
    arranged.some((clip) => clip.start_time === 0 && clip.end_time === 8),
    `arrangement ${JSON.stringify(arranged)}`,
  );
  await shot(page, 'l3-drum-rack');

  if (WITH_CLAUDE) {
    step('Claude Code lee el mismo índice por MCP (con la app abierta)');
    const electronPath = execFileSync('node', ['-p', "require('electron')"], { cwd: APP_DIR })
      .toString()
      .trim();
    const config = join(userData, 'mcp.json');
    writeFileSync(
      config,
      JSON.stringify({
        mcpServers: {
          frequencia: {
            command: electronPath,
            args: [join(APP_DIR, 'out', 'main', 'mcp.js')],
            env: { ELECTRON_RUN_AS_NODE: '1', FREQUENCIA_USER_DATA: userData },
          },
        },
      }),
    );
    const answer = execFileSync(
      'claude',
      [
        '-p',
        'Usá la tool search_samples de frequencia para buscar 3 kicks (drum: kick) y respondé solo con sus nombres, uno por línea.',
        '--mcp-config',
        config,
        '--strict-mcp-config',
        '--allowedTools',
        'mcp__frequencia__search_samples',
        '--model',
        'haiku',
      ],
      { encoding: 'utf8', timeout: 600_000, shell: process.platform === 'win32' },
    );
    console.log(
      answer
        .trim()
        .split('\n')
        .map((line) => `  ${line}`)
        .join('\n'),
    );
    check(/kick/i.test(answer), 'Claude Code did not return kicks');
  }
  console.log('✓ Librería, chat y MCP OK');
} catch (error) {
  await shot(page, 'l-fallo');
  throw error;
} finally {
  await app.close();
  step('Limpiar: borrar los tracks que agregó el agente al final y volver el tempo');
  // Nunca por nombre (Live renombra tracks solos): solo se borran los agregados al final, y
  // solo si los que ya existían siguen intactos. Si no, se avisa y no se toca nada.
  const after = (await live.call('get_session_info', {})).tracks;
  const devices = (track: (typeof after)[number] | undefined): string =>
    JSON.stringify(track?.devices.map((device) => device.class_name) ?? null);
  const intact = before.tracks.every((track, i) => devices(after[i]) === devices(track));
  if (intact) {
    for (let i = after.length - 1; i >= before.tracks.length; i -= 1) {
      await live.call('delete_track', { track_index: i });
    }
    await live.call('set_tempo', { tempo: before.tempo });
  } else {
    console.error(
      '  ⚠ El agente modificó tracks que ya existían: no se limpia nada automáticamente. ' +
        'Revisá el set y usá Ctrl+Z en Live.',
    );
    process.exitCode = 1;
  }
  live.close();
}

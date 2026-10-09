/**
 * Fase 6 de punta a punta, contra Live real (no corre en CI):
 * indexa una carpeta real de samples, la recorre en la Librería y genera con Quick Loop un
 * loop reproducible por seed. No usa ningún modelo de IA.
 *
 *   pnpm --filter @frequencia/desktop e2e:quickloop [carpeta]
 *
 * Por defecto indexa la Core Library de Ableton. Usa una carpeta de datos aislada y al final
 * borra los tracks que creó y vuelve el tempo a como estaba.
 */
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { AbletonClient, resolveConnectionOptions } from '@frequencia/ableton-bridge';
import { indexFolder, SampleDatabase } from '@frequencia/sample-library';
import { _electron as electron, type Page } from 'playwright';

import { markTestWindow } from './mark-window.js';

const APP_DIR = resolve(import.meta.dirname, '..');
const SHOTS = process.env.E2E_SHOTS ?? join(tmpdir(), 'frequencia-e2e');
const FOLDER =
  process.argv[2] ?? 'C:/ProgramData/Ableton/Live 12 Suite/Resources/Core Library/Samples';
const SEED = 2026;

if (!existsSync(FOLDER)) throw new Error(`No existe la carpeta de samples: ${FOLDER}`);
mkdirSync(SHOTS, { recursive: true });

function step(title: string): void {
  console.log(`▸ ${title}`);
}

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
  console.log(`  captura: ${name}.png`);
}

function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

// Carpeta de datos aislada, con la app ya configurada y la librería indexada.
const userData = mkdtempSync(join(tmpdir(), 'frequencia-userdata-'));
writeFileSync(
  join(userData, 'settings.json'),
  JSON.stringify({
    settings: {
      provider: 'groq',
      modelId: 'openai/gpt-oss-120b',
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
step(`Indexar ${FOLDER}`);
const database = new SampleDatabase(join(userData, 'samples.db'));
database.addFolder(FOLDER);
const indexed = await indexFolder(database, FOLDER);
database.close();
console.log(`  ${String(indexed.added)} samples`);

const live = new AbletonClient(await resolveConnectionOptions());
const before = await live.call('get_session_info', {});
const trackNames = async (): Promise<string[]> =>
  (await live.call('get_session_info', {})).tracks.map((track) => track.name);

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

const partsText = async (): Promise<string> =>
  (await page.locator('[aria-live="polite"] li').allTextContents()).join(' | ');

try {
  step('Librería: carpeta indexada, búsqueda y preview');
  await page.getByRole('button', { name: 'Librería' }).click();
  await page.getByRole('heading', { name: 'Librería de samples' }).waitFor();
  await page.getByText(`${String(indexed.added)} samples`).waitFor({ timeout: 10_000 });
  await page.getByRole('searchbox', { name: 'Buscar samples' }).fill('house');
  await page.getByRole('button', { name: 'Loops', exact: true }).click();
  const firstRow = page.locator('tbody tr').first();
  await firstRow.waitFor({ timeout: 10_000 });
  await firstRow.getByRole('button', { name: /^Escuchar / }).click();
  const playing = await page.evaluate(async () => {
    const audio = document.querySelector('audio');
    await new Promise((resolveWait) => setTimeout(resolveWait, 600));
    return audio !== null && !audio.paused && audio.currentTime > 0;
  });
  check(playing, 'the preview did not play');
  await shot(page, 'q1-libreria');
  await firstRow.getByRole('button', { name: /^Parar / }).click();

  step(`Quick Loop: seed ${String(SEED)}, kit de one-shots + melódico`);
  await page.getByRole('button', { name: 'Quick Loop' }).click();
  await page.getByLabel('Tempo').fill('124');
  await page.getByRole('button', { name: '2', exact: true }).click();
  await page.getByRole('button', { name: 'Bajo' }).click();
  await page.getByRole('button', { name: 'Kit de one-shots' }).click();
  await page.getByLabel('Seed (vacía = una nueva)').fill(String(SEED));
  await page.getByRole('button', { name: 'Generar' }).click();
  await page.getByText(String(SEED), { exact: true }).waitFor({ timeout: 60_000 });
  const first = await partsText();
  console.log(`  ${first}`);
  await shot(page, 'q2-quickloop');
  const created = (await trackNames()).filter((name) => name.startsWith('QL '));
  const session = await live.call('get_session_info', {});
  const hello = await live.connect();
  if (hello.capabilities.includes('drum_rack_chains')) {
    // Live 12.3+: el kit va en un solo track con Drum Rack.
    check(created.join() === 'QL Drums,QL Melodic', `tracks in Live: ${created.join()}`);
    const drums = session.tracks.find((track) => track.name === 'QL Drums');
    check(drums?.devices[0]?.class_name === 'DrumGroupDevice', `drums ${JSON.stringify(drums)}`);
  } else {
    check(
      created.join() === 'QL Kick,QL Snare,QL Hihat,QL Melodic' ||
        created.join() === 'QL Kick,QL Clap,QL Hihat,QL Melodic',
      `tracks in Live: ${created.join()}`,
    );
    const kick = session.tracks.find((track) => track.name === 'QL Kick');
    check(kick?.devices[0]?.class_name === 'OriginalSimpler', `kick ${JSON.stringify(kick)}`);
  }
  check(Math.abs(session.tempo - 124) < 1e-6, `tempo ${String(session.tempo)}`);

  step('Escuchar en Live y parar');
  await page.getByRole('button', { name: 'Escuchar en Live' }).click();
  await page.getByRole('button', { name: 'Parar' }).waitFor();
  let sounding = false;
  for (let i = 0; i < 40 && !sounding; i += 1) {
    sounding = (await live.call('get_session_info', {})).is_playing;
    if (!sounding) await new Promise((resolveWait) => setTimeout(resolveWait, 100));
  }
  check(sounding, 'Live did not start playing');
  await new Promise((resolveWait) => setTimeout(resolveWait, 1500));
  await page.getByRole('button', { name: 'Parar' }).click();
  await live.call('set_playback', { playing: false });

  step('Shuffle reemplaza el resultado');
  await page.getByRole('button', { name: 'Shuffle' }).click();
  await page
    .getByText(String(SEED), { exact: true })
    .waitFor({ state: 'detached', timeout: 60_000 });
  const shuffled = (await trackNames()).filter((name) => name.startsWith('QL '));
  check(shuffled.length >= 2 && shuffled.length <= 4, `after shuffle: ${shuffled.join()}`);
  await shot(page, 'q3-shuffle');

  step('La misma seed reproduce el mismo loop');
  await page.getByLabel('Seed (vacía = una nueva)').fill(String(SEED));
  await page.getByRole('button', { name: 'Generar' }).click();
  await page.getByText(String(SEED), { exact: true }).waitFor({ timeout: 60_000 });
  const again = await partsText();
  check(again === first, `seed ${String(SEED)} gave a different loop:\n${first}\n${again}`);
  console.log('✓ Quick Loop OK: la seed reproduce el mismo loop.');
} catch (error) {
  await shot(page, 'q-fallo');
  throw error;
} finally {
  await app.close();
  step('Limpiar: borrar los tracks QL y volver el tempo');
  for (let i = (await trackNames()).length - 1; i >= 0; i -= 1) {
    const name = (await trackNames())[i] ?? '';
    if (name.startsWith('QL ') && !before.tracks.some((track) => track.name === name)) {
      await live.call('delete_track', { track_index: i });
    }
  }
  await live.call('set_tempo', { tempo: before.tempo });
  live.close();
}

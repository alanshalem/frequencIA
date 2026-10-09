/**
 * Recorrido end-to-end de la app real contra Live real (no corre en CI: necesita Live
 * abierto con FrequencIA y una API key de Groq en el .env del repo).
 *
 *   pnpm --filter @frequencia/desktop e2e
 *
 * Usa una carpeta de datos aislada y deshace en Live todo lo que crea.
 */
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { _electron as electron, type Page } from 'playwright';

const APP_DIR = resolve(import.meta.dirname, '..');
const DOTENV = resolve(APP_DIR, '../../.env');
const SHOTS = process.env.E2E_SHOTS ?? join(tmpdir(), 'frequencia-e2e');
const MUTATING_CARD =
  /^(Crear track MIDI|Escribir batería|Cambiar tempo|Crear clip MIDI|Agregar notas): Hecho$/;

if (existsSync(DOTENV)) process.loadEnvFile(DOTENV);
const groqKey = process.env.GROQ_API_KEY;
if (groqKey === undefined || groqKey === '') throw new Error('Falta GROQ_API_KEY en el .env');
mkdirSync(SHOTS, { recursive: true });

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
  console.log(`  captura: ${name}.png`);
}

function step(title: string): void {
  console.log(`▸ ${title}`);
}

const app = await electron.launch({
  args: [join(APP_DIR, 'out', 'main', 'index.js')],
  cwd: APP_DIR,
  env: {
    ...process.env,
    FREQUENCIA_USER_DATA: mkdtempSync(join(tmpdir(), 'frequencia-userdata-')),
  },
});
const page = await app.firstWindow();
page.on('console', (message) => {
  if (message.type() === 'error') console.log(`  [renderer] ${message.text()}`);
});

try {
  step('Onboarding');
  await page.getByRole('heading', { name: 'Conectemos con tu Live' }).waitFor();
  await page.getByText(/usa .*User Library/).waitFor({ timeout: 10_000 });
  await shot(page, '01-onboarding');

  await page.getByRole('button', { name: 'Probar conexión' }).click();
  await page.getByText(/^Conectado a Live/).waitFor({ timeout: 20_000 });

  await page.getByText('Groq', { exact: true }).click();
  await page.locator('#api-key').fill(groqKey);
  await page.getByRole('button', { name: 'Guardar' }).click();
  await page.getByText('guardada y cifrada en este equipo').waitFor();
  await page.getByRole('button', { name: 'Probar el modelo' }).click();
  await page.getByText('El modelo responde y usa tools.').waitFor({ timeout: 90_000 });
  await shot(page, '02-onboarding-listo');

  await page.getByRole('button', { name: 'Empezar', exact: true }).click();
  await page.getByRole('heading', { name: '¿Qué hacemos en el set?' }).waitFor();
  await shot(page, '03-chat-vacio');

  step('Chat: beat en un track nuevo');
  await page
    .getByLabel('Pedido')
    .fill('Creá un track MIDI nuevo llamado "E2E Drums" y escribí un beat house de 2 compases.');
  await page.keyboard.press('Enter');
  await page
    .getByRole('article', { name: 'Escribir batería: Hecho' })
    .waitFor({ timeout: 120_000 });
  await page.getByRole('button', { name: 'Enviar' }).waitFor({ timeout: 120_000 });
  await page.getByLabel('Estado de Live').getByText('E2E Drums').waitFor({ timeout: 15_000 });
  await shot(page, '04-chat-beat');

  step('Deshacer lo creado');
  const cards = await page
    .getByRole('article')
    .evaluateAll((elements) => elements.map((element) => element.getAttribute('aria-label') ?? ''));
  const changes = cards.filter((label) => MUTATING_CARD.test(label)).length;
  for (let i = 0; i < changes; i += 1) {
    await page.getByRole('button', { name: 'Deshacer el último cambio' }).click();
    await page.getByText('Se deshizo el último cambio en Live.').waitFor();
    await page.getByRole('button', { name: 'Cerrar aviso' }).click();
  }
  await page
    .getByLabel('Estado de Live')
    .getByText('E2E Drums')
    .waitFor({ state: 'detached', timeout: 15_000 });
  await shot(page, '05-deshecho');
  console.log(`✓ Flujo completo OK (${String(changes)} cambios deshechos). Capturas en ${SHOTS}`);
} catch (error) {
  await shot(page, 'fallo');
  throw error;
} finally {
  await app.close();
}

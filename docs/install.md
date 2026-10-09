# Instalación

## Instalar la app (usuarios)

Descargá el instalador del último release en GitHub (**Releases**):

| Sistema                 | Archivo                          |
| ----------------------- | -------------------------------- |
| Windows 10/11 (x64)     | `frequencIA-Setup-<versión>.exe` |
| macOS con Apple Silicon | `frequencIA-<versión>-arm64.dmg` |
| macOS con Intel         | `frequencIA-<versión>-x64.dmg`   |

Los builds **no están firmados** (no hay certificado de desarrollador todavía), así que el
sistema avisa la primera vez:

- **Windows (SmartScreen):** "Windows protegió tu PC" → **Más información** → **Ejecutar de
  todas formas**. El instalador deja elegir la carpeta y no pide permisos de administrador.
- **macOS (Gatekeeper):** arrastrá frequencIA a Aplicaciones y abrila con **clic derecho →
  Abrir → Abrir** (solo la primera vez). Si macOS dice que la app "está dañada", es la marca
  de cuarentena de la descarga: `xattr -dr com.apple.quarantine /Applications/frequencIA.app`.

Después, el onboarding de la app detecta tu User Library, instala el Remote Script y prueba la
conexión con Live. La app no necesita Node ni Python: el Remote Script corre con el Python de
Live y el servidor MCP con el propio ejecutable de la app.

Datos de la app (ajustes, conversaciones, índice de samples): `%APPDATA%requencIA` en
Windows y `~/Library/Application Support/frequencIA` en macOS. Desinstalar la app no los
borra.

## Armar los instaladores

```sh
pnpm --filter @frequencia/desktop dist   # Windows: .exe en apps/desktop/dist; macOS: .dmg
```

- **electron-builder** con NSIS (Windows) y DMG (macOS, arm64 y x64). La config está en
  `apps/desktop/electron-builder.config.cjs`; el ícono sale de `apps/desktop/build/icon.svg`
  (`pnpm --filter @frequencia/desktop exec electron scripts/render-icon.cjs` lo rasteriza).
- Sin módulos nativos (SQLite viene con Electron): no hay nada que recompilar por plataforma.
- Fuses de Electron: `RunAsNode` queda **encendido** porque el servidor MCP corre con el
  ejecutable de la app (`ELECTRON_RUN_AS_NODE=1`); `NODE_OPTIONS`, `--inspect` y cargar la app
  fuera del `app.asar` quedan apagados.
- `apps/desktop/e2e/packaged.smoke.ts` prueba el build empaquetado: abre la ventana y lista
  las tools del servidor MCP.

### Release en CI

Un tag `v*` (con la misma versión que `apps/desktop/package.json`) dispara
`.github/workflows/release.yml`: arma el `.exe` en `windows-latest` y los `.dmg` en
`macos-latest`, corre el smoke test sobre cada build y publica el release con los
instaladores. Correrlo a mano (_Run workflow_) solo arma los artefactos, sin publicar.

```sh
git tag v0.1.0 && git push origin v0.1.0
```

### Firma (opcional, no bloquea)

El pipeline firma solo si encuentra estos secretos en el repo:

| Secreto                                                    | Para qué                                                   |
| ---------------------------------------------------------- | ---------------------------------------------------------- |
| `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD`                     | Certificado de firma de código de Windows (PFX en base64). |
| `MAC_CSC_LINK`, `MAC_CSC_KEY_PASSWORD`                     | Certificado "Developer ID Application" (P12 en base64).    |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | Notarización de Apple.                                     |

Sin certificado de macOS, la app se firma ad-hoc (Apple Silicon no corre apps sin ninguna
firma) y sin hardened runtime.

### Actualizaciones automáticas (pendiente)

Fuera de alcance por ahora. Para agregarlas: `electron-updater` en main, `publish: github`
en la config de electron-builder (genera `latest.yml` / `latest-mac.yml` junto a los
instaladores) y, en macOS, firma + notarización (Squirrel.Mac no actualiza apps sin firmar).

## Entorno de desarrollo

Requisitos: Node 24+, pnpm 12+, [uv](https://docs.astral.sh/uv/) y Git.

```sh
pnpm install
(cd remote-script && uv sync)

pnpm lint && pnpm typecheck && pnpm test   # TypeScript
pnpm py:lint && pnpm py:test               # Remote Script (Python)
pnpm test:interop                          # cliente TS ↔ Remote Script Python por TCP
```

`uv` instala Python 3.12 para el tooling (pytest, ruff, vermin). El Remote Script en sí
corre con el Python embebido de Live (3.7 en Live 11, 3.11 en Live 12), así que `vermin`
exige sintaxis compatible con 3.7.

## Remote Script en Live (desarrollo)

1. En Live: **Settings → Library → Location of User Library**. En una instalación nueva no
   hay ninguna configurada y Live **no escanea** los Remote Scripts: elegí
   `Documents\Ableton` (Windows) o `~/Music/Ableton` (macOS) y reiniciá Live.
2. `pnpm remote:install` copia `remote-script/FrequencIA` y los schemas a
   `User Library/Remote Scripts/FrequencIA`, y genera `frequencia.json` con el token.
   - Windows: `%USERPROFILE%\Documents\Ableton\User Library` (o la de OneDrive).
   - macOS: `~/Music/Ableton/User Library`.
   - Si la moviste: `pnpm remote:install --user-library "<carpeta>"`.
3. Abrí Live → **Preferences → Link, Tempo & MIDI → Control Surface** → **FrequencIA**,
   con Input y Output en None.
4. `pnpm bridge:ping` tiene que mostrar la versión de Live.
5. Probá comandos con `pnpm bridge:call <comando> '<json>'` (ver
   [`manual-test-checklist.md`](manual-test-checklist.md)).

Después de cambiar código Python, reinstalá y reiniciá Live (o desactivá y reactivá la
Control Surface). El log queda en `User Library/Remote Scripts/FrequencIA/logs/frequencia.log`.

> En PowerShell 7.3+ el JSON va entre comillas simples, igual que en bash:
> `pnpm bridge:call set_tempo '{"tempo":124}'`.

Para verificar todo de una: `pnpm live:check` (hace cambios, los comprueba y los deshace).

### Sin Live

`pnpm fake-live` levanta el Remote Script real sobre fakes del LOM en `127.0.0.1:9877`
(sin token). Sirve para probar la CLI y el agente sin Live: `pnpm agent --port 9877 "..."`.

## App de escritorio (desarrollo)

```sh
pnpm app        # electron-vite dev: abre la app con recarga en caliente
pnpm app:e2e    # build + recorrido completo contra Live real (ver abajo)
```

- La primera vez muestra el onboarding: detecta la User Library desde las preferencias de
  Live, instala el Remote Script, prueba la conexión y configura el modelo.
- Las API keys se cargan en Ajustes y se guardan **cifradas** con el sistema operativo
  (`safeStorage`: DPAPI en Windows, Keychain en macOS). La app no lee el `.env`.
- Datos de la app (ajustes y conversaciones): `%APPDATA%/frequencIA` en Windows,
  `~/Library/Application Support/frequencIA` en macOS.
- `pnpm app:e2e` maneja la app con Playwright: necesita Live abierto con FrequencIA y
  `GROQ_API_KEY` en el `.env`. Usa una carpeta de datos aislada (`FREQUENCIA_USER_DATA`)
  y deshace en Live todo lo que crea.

## Agente por CLI

```sh
pnpm agent "creá un beat de 4 compases"              # Ollama gpt-oss:20b (default)
pnpm agent --provider anthropic "subí el tempo a 128"  # requiere ANTHROPIC_API_KEY
pnpm agent                                            # chat: /deshacer, /nueva, /salir
pnpm agent --help
```

- Ollama: tiene que estar corriendo, con el modelo instalado (`ollama pull gpt-oss:20b`).
  El contexto por defecto es de 16k tokens (`--ctx` para cambiarlo).
- Cloud: la API key va por variable de entorno (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`,
  `GOOGLE_GENERATIVE_AI_API_KEY`, `GROQ_API_KEY`); nunca se escribe en disco ni en logs.
- Las conversaciones quedan en `~/.frequencia/conversations` (o `FREQUENCIA_HOME`).

## Usuarios finales

> Se completa en la Fase 7 (instaladores `.exe` / `.dmg`).

Pendiente de documentar:

- Abrir builds sin firmar en Windows (SmartScreen → "Más información" → "Ejecutar de todas formas").
- Abrir builds sin firmar en macOS (Gatekeeper → clic derecho → "Abrir", o
  `xattr -dr com.apple.quarantine`).

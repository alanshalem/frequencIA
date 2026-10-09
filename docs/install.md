# Instalación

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

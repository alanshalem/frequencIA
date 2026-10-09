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

1. Abrí Live una vez, para que cree la User Library, y cerralo.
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

### Sin Live

`pnpm fake-live` levanta el Remote Script real sobre fakes del LOM en `127.0.0.1:9877`
(sin token). Sirve para probar la CLI y, en las próximas fases, el agente.

## Usuarios finales

> Se completa en la Fase 7 (instaladores `.exe` / `.dmg`).

Pendiente de documentar:

- Abrir builds sin firmar en Windows (SmartScreen → "Más información" → "Ejecutar de todas formas").
- Abrir builds sin firmar en macOS (Gatekeeper → clic derecho → "Abrir", o
  `xattr -dr com.apple.quarantine`).

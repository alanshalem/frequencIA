# frequencIA

Asistente de producción con IA para Ableton Live 11/12. Proyecto educativo: ver
[`SPEC.md`](SPEC.md).

```sh
pnpm agent "creá un beat de 4 compases"   # Ollama gpt-oss:20b, contra tu Live
```

## Estructura

```
apps/desktop/          # Electron: main (servicios + IPC), preload, renderer (React)
packages/
  core/                # dominio, teoría musical, tools, prompt del productor (sin infraestructura)
  ableton-bridge/      # cliente TCP + protocolo (zod) + AbletonGateway + CLI de diagnóstico
  llm/                 # catálogo de modelos + createModel() para 5 providers
  agent/               # loop del agente (AI SDK v7) + CLI `pnpm agent`
  sample-library/      # índice de samples (node:sqlite) + indexador incremental
  mcp-server/          # servidor MCP stdio sobre el mismo registry de tools
remote-script/
  FrequencIA/          # Remote Script (Python 3.7+, solo stdlib)
  tests/               # pytest con fakes del LOM
  dev/fake_live.py     # el Remote Script real sobre fakes (`pnpm fake-live`)
protocol/
  schemas/             # JSON Schema: fuente de verdad TS ↔ Python
  fixtures/            # casos válidos/inválidos que validan ambos lados
docs/
```

Los paquetes se crean en la fase que los necesita (YAGNI).

## Comandos

| Comando                           | Qué hace                                                        |
| --------------------------------- | --------------------------------------------------------------- |
| `pnpm app`                        | App de escritorio en modo desarrollo.                           |
| `pnpm app:e2e`                    | Recorrido completo de la app contra Live real (Playwright).     |
| `pnpm agent [pedido]`             | Agente productor (one-shot o chat). `pnpm agent --help`.        |
| `pnpm mcp`                        | Servidor MCP por stdio (desarrollo).                            |
| `pnpm remote:install`             | Instala el Remote Script en la User Library.                    |
| `pnpm bridge:ping`                | Conecta con Live y muestra versión y capacidades.               |
| `pnpm bridge:call <cmd> '<json>'` | Ejecuta un comando del protocolo.                               |
| `pnpm live:check`                 | Verifica el Remote Script contra Live real y deshace todo.      |
| `pnpm fake-live`                  | Remote Script real sobre fakes del LOM, para trabajar sin Live. |
| `pnpm test` / `pnpm py:test`      | Tests TS / Python. `pnpm test:interop`: TS ↔ Python por TCP.    |

Setup completo en [`docs/install.md`](docs/install.md).

## Usar desde Claude Code (MCP)

Claude Code (o cualquier cliente MCP) puede manejar Live con las mismas tools que el agente
de la app, usando tu propia cuenta. La app muestra el comando exacto en **Ajustes → Usar
desde Claude Code**. Lanza el ejecutable de frequencIA en modo Node, así no hace falta tener
Node instalado:

```sh
claude mcp add frequencia --scope user -e ELECTRON_RUN_AS_NODE=1 -- "<frequencIA.exe>" "<.../out/main/mcp.js>"
```

En desarrollo, sin build: `claude mcp add frequencia -- node <repo>/node_modules/tsx/dist/cli.mjs <repo>/packages/mcp-server/src/bin.ts`
(con `node` directo: en Windows `pnpm` es un `.cmd` que algunos clientes no pueden lanzar).
Las tools destructivas piden en su descripción confirmar con el usuario, y llevan la
anotación `destructiveHint`.

## Decisiones

| Decisión                                                                       | Por qué                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Electron (no Tauri)                                                            | AI SDK, MCP SDK y el cliente TCP son Node: un solo runtime, sin sidecars.                                                                                                                                                              |
| Paquetes internos consumidos como fuente TS                                    | Sin paso de build por paquete; electron-vite / tsx bundlean.                                                                                                                                                                           |
| TypeScript 6.0.x                                                               | typescript-eslint 8 todavía no soporta TS 7.                                                                                                                                                                                           |
| Contrato por fixtures compartidos                                              | Ambos lados se testean contra los mismos casos; ningún lado puede divergir.                                                                                                                                                            |
| Validador mínimo de JSON Schema en Python                                      | Live no permite instalar `jsonschema`: los params se validan en runtime contra los mismos schemas que TS.                                                                                                                              |
| `vermin -t=3.7-` en CI                                                         | No hay Python 3.7 en los runners; vermin garantiza la sintaxis para Live 11.                                                                                                                                                           |
| Un comando = un paso de undo                                                   | `begin/end_undo_step`, verificado en Live 12.4.1. `create_midi_clip` acepta `notes` para que un patrón entero sea un solo Ctrl+Z.                                                                                                      |
| Main thread: `Live.Base.Timer` → `schedule_message` → `update_display`         | Con `_Framework` el tick del host corre a ~3 Hz (latencia ~330 ms); con `Live.Base.Timer` a 20 ms la latencia mediana es 63 ms (Live 12.4.1).                                                                                          |
| Comparar objetos del LOM por `_live_ptr`                                       | Los wrappers Python no son únicos (idea tomada de bschoepke/ableton-live-mcp).                                                                                                                                                         |
| Solo la API extendida de notas                                                 | Live 12 muestra un modal si un script usa la API vieja (`set_notes`).                                                                                                                                                                  |
| Tools en `core` que nunca lanzan                                               | Input inválido → error estructurado para que el modelo corrija y reintente (clave en modelos locales).                                                                                                                                 |
| El estado del set se inyecta en cada turno                                     | El modelo siempre "lee antes de actuar" sin gastar un paso.                                                                                                                                                                            |
| Tools musicales de alto nivel                                                  | `write_drum_pattern` hace la teoría en código determinístico; el modelo no calcula números MIDI.                                                                                                                                       |
| Prompt del productor en inglés                                                 | Los modelos locales chicos siguen mejor instrucciones en inglés; responde en el idioma del usuario.                                                                                                                                    |
| Aprobación de tools destructivas con el AI SDK v7                              | `toolApproval` nativo; el CLI pregunta s/N.                                                                                                                                                                                            |
| Turnos abortados o fallidos no se guardan                                      | Evita tool calls sin resultado en el historial; el estado real se relee en el turno siguiente.                                                                                                                                         |
| Ollama vía `ai-sdk-ollama`                                                     | Provider nativo: permite `num_ctx` (16k por defecto) y el `think` de gpt-oss.                                                                                                                                                          |
| Catálogo con precios solo verificados                                          | La spec pide el costo "cuando se conozca": los no verificados quedan en `null`.                                                                                                                                                        |
| MCP con el ejecutable de la app y `ELECTRON_RUN_AS_NODE=1`                     | El usuario no necesita Node (Claude Code ya no lo requiere). Costo: el fuse `RunAsNode` de Electron queda habilitado en el build (Fase 7).                                                                                             |
| SDK de MCP v2 (`@modelcontextprotocol/server`), no `@modelcontextprotocol/sdk` | La spec nombra el paquete v1; la v2 es la línea estable que lo reemplaza (spec MCP 2026-07-28) y acepta los schemas de zod 4 directo.                                                                                                  |
| Instrucciones MCP = reglas propias + criterio musical del productor            | Claude Code no recibe `<current_set>` en cada turno: sus reglas piden leer el set con `get_session_info`. Lo musical sale de `producer.md`, sin duplicarlo.                                                                            |
| Estado del set en el mensaje del usuario, no en el system prompt               | System prompt fijo: prompt caching en todos los providers e historial append-only (los modelos que validan el thinking previo rechazan ediciones).                                                                                     |
| IPC tipado con zod en main                                                     | Un solo contrato (`shared/ipc.ts`); el renderer solo importa tipos y constantes (lo asegura ESLint).                                                                                                                                   |
| Electron con `sandbox: true` y preload CJS mínimo                              | El renderer no toca Node; todo pasa por `window.frequencia`.                                                                                                                                                                           |
| API keys con `safeStorage`                                                     | Si el sistema no puede cifrar, no se guardan (nunca en texto plano).                                                                                                                                                                   |
| main bundleado entero (electron-vite)                                          | Los paquetes del workspace son fuente TS; sin dependencias externas en runtime.                                                                                                                                                        |
| Fuentes incluidas (`@fontsource`)                                              | Sin CDN: ningún dato sale de la máquina.                                                                                                                                                                                               |
| Parámetros por el texto que muestra Live                                       | El modelo dice "800 Hz" o "-6 dB"; el script lo convierte con `str_for_value`. Funciona igual con devices nativos y plugins, sin tablas de escalas.                                                                                    |
| Índice del browser incremental en el main thread                               | Recorrer el browser entero bloquearía Live: se indexa 5 ms por tick cuando no hay comandos.                                                                                                                                            |
| `load_instrument`: nombre nativo → `insert_device`; si no, browser             | `insert_device` es rápido y determinístico (Live 12); el browser cubre kits, presets y Live 11. Con varios candidatos el modelo elige.                                                                                                 |
| Acordes y bajos en código (`harmony.ts`, `arrangers.ts`)                       | Como la batería: voicings con voice leading y patrones de bajo determinísticos; el bajo puede seguir los acordes de otro clip.                                                                                                         |
| Mixer en dB y paneo "25L / C / 30R"                                            | Lo que ve el productor en Live; el script lo convierte con `str_for_value` igual que los parámetros.                                                                                                                                   |
| Automatización solo dentro de clips de Session                                 | El LOM expone envolventes de clip (`insert_step`); la automatización del Arrangement no tiene API.                                                                                                                                     |
| Agrupar tracks y efectos en returns: no soportados                             | No hay API para agrupar; los devices en returns quedan para más adelante.                                                                                                                                                              |
| `delete_track` es la única tool destructiva                                    | Todo lo demás se deshace con un Ctrl+Z; borrar pide aprobación (app) o confirmación (MCP).                                                                                                                                             |
| Historial compacto para el modelo                                              | De los turnos anteriores el modelo ve solo el pedido y la respuesta final; el estado del set llega en cada mensaje. Entra en límites chicos (Groq gratis: 8000 tokens por pedido) y en modelos locales. Se guarda completo para la UI. |
| 31 tools y schema compacto                                                     | Variantes de una acción van en una tool (`create_track`, `transport`, `transform_clip`). Al modelo se le manda el schema sin `$schema`, largos ni límites de enteros; zod valida igual.                                                |
| SQLite con `node:sqlite`, no `better-sqlite3`                                  | Viene con Node 24 / Electron 44: sin módulo nativo que recompilar por plataforma, y el servidor MCP (modo Node) abre el mismo índice en solo lectura (WAL). Probado en Electron 44.7.                                                  |
| BPM, tonalidad y tags salen del nombre y las carpetas                          | Como pide la spec; la duración se lee del header (`music-metadata`). Los multisamples cuentan como one-shots.                                                                                                                          |
| Quick Loop: loops como clips de audio; kit de one-shots en un Drum Rack        | Los loops se warpean al tempo (Live 12 `create_audio_clip`). El kit va en un solo track con Drum Rack (Live 12.3: `insert_chain`, `in_note`, `Chain.insert_device`) en las notas General MIDI; sin 12.3, un Simpler por track.         |
| `build_drum_rack` elige samples por voz y crea su track                        | Un modelo chico arma un kit en una llamada, sin búsquedas previas (en Groq gratis cada paso cuesta un minuto).                                                                                                                         |
| Cargar samples son 2 pasos de undo                                             | Live registra las cargas de un comando como un paso aparte (medido en 12.4.1); las tools lo reportan en `undo_steps`.                                                                                                                  |
| Reparar nombres de tool con restos de formato                                  | gpt-oss a veces llama a `func=functions.create_track`; el agente lo corrige (`repairToolCall`) en vez de cortar el turno.                                                                                                              |
| Instaladores con electron-builder; release por tag                             | NSIS + DMG (arm64/x64), smoke test del build en CI y release con `gh`. Firma por secretos opcionales; sin certificado, ad-hoc en macOS.                                                                                                |
| Shuffle borra solo los tracks del último Quick Loop                            | Los busca por nombre desde el final del set; si el usuario renombró uno, no se toca.                                                                                                                                                   |
| Preview de samples por un protocolo propio (`frequencia-sample://ID`)          | El renderer no tiene acceso a archivos: main sirve por id solo lo que está en el índice.                                                                                                                                               |

## Referencias estudiadas

[bschoepke/ableton-live-mcp](https://github.com/bschoepke/ableton-live-mcp),
[glincker/ableton-skills](https://github.com/glincker/ableton-skills),
[ideoforms/AbletonOSC](https://github.com/ideoforms/AbletonOSC) y
[ahujasid/ableton-mcp](https://github.com/ahujasid/ableton-mcp) (todos MIT): se usaron para
contrastar el uso del LOM y tomar ideas de diseño. No se copió código.

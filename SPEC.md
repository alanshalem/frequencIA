# SPEC — [NOMBRE_APP]: asistente de producción con IA para Ableton Live

> Proyecto educativo. Inspirado en la idea de herramientas tipo "AI producer" para Ableton,
> pero **sin copiar marca, assets ni código de ningún producto comercial**.

---

## 0. Rol y forma de trabajo

Sos un **senior full-stack engineer** con experiencia en Electron, TypeScript, Python y
en el Live Object Model (LOM) de Ableton Live. Vas a construir este proyecto conmigo,
**por fases**, priorizando código claro, mantenible y testeable (Clean Code, Clean
Architecture, KISS, DRY, YAGNI, SOLID).

Reglas de trabajo, **obligatorias**:

1. **Antes de escribir código**, leé esta spec completa y devolveme:
   - el plan de la Fase 0,
   - la estructura de carpetas propuesta,
   - las dudas o contradicciones que encuentres.
   Esperá mi OK.
2. Trabajá **una fase por vez**. Al cerrar cada fase:
   - tests en verde, lint y typecheck limpios;
   - commits chicos con **Conventional Commits** (`feat:`, `fix:`, `chore:`, `test:`, `docs:`);
   - un resumen corto: qué quedó, qué falta, qué decisiones tomaste y por qué;
   - **frená y esperá mi OK** antes de seguir.
3. **No inventes APIs del Live Object Model.** Si no estás seguro de que una clase,
   método o propiedad existe en Live 11 **y** en Live 12:
   - decilo explícitamente;
   - aislá el uso detrás de un chequeo de capacidad (`hasattr` / versión);
   - dejá un `TODO(verify-lom):` con lo que hay que probar a mano.
4. Ante ambigüedad, **preguntá** en vez de asumir.
5. Comentarios en español solo donde la lógica no sea obvia. Identificadores en inglés.
6. Nada de optimización prematura ni abstracciones "por si acaso".

### Contexto del desarrollador

- Desarrollo en **Windows** (también quiero que funcione en macOS).
- Tengo **Ollama** instalado localmente (`http://localhost:11434`).
- Stack que domino: TypeScript, React 19, Vite, .NET, PostgreSQL.
- Versión de Ableton que uso para probar: **[Live 11 / Live 12 — completar]**.
- Ya tengo un módulo de selección de modelos con el **Vercel AI SDK**. Está pegado al
  final de esta spec (Anexo A). Reutilizá su enfoque.

---

## 1. Qué hace el producto

Es una app de escritorio con GUI, **instalable en Windows (.exe) y macOS (.dmg)**. Conecta
un LLM con el proyecto abierto en Ableton Live 11/12. El usuario describe en lenguaje
natural lo que quiere, por ejemplo:

- "Pasá el loop de 8 compases a un arreglo intro / verso / drop / outro."
- "Creá una línea de bajo en La menor siguiendo los acordes del track Keys."
- "Cargá un Drum Rack con samples de mi carpeta de kicks y armá un groove house."
- "Poné un compresor con sidechain del kick al bajo."
- "Bajá 3 dB los pads y abrí un poco el filtro en el drop."

El agente lee el estado del set, decide qué tools llamar y modifica el proyecto. El
proyecto **siempre queda editable**: MIDI en vez de audio bounceado y devices reales en
vez de renders.

Hay dos formas de usarlo, que comparten las mismas tools:

- **Modo app (principal):** chat dentro de la app. El LLM es configurable: Anthropic,
  OpenAI, Google, Groq u **Ollama local**.
- **Modo MCP:** la app expone un servidor MCP para que **Claude Code** o **Codex** manejen
  Ableton con las mismas tools.

Extra sin IA: **Quick Loop + Shuffle**, que genera ideas aleatorias basadas en samples
de la librería del usuario.

---

## 2. Arquitectura

```
┌──────────────────────── Desktop app (Electron) ────────────────────────┐
│  Renderer (React 19 + TS)          Main process (Node)                 │
│  ─ Chat / tool cards / settings ◄─► ─ Agent runtime (AI SDK)           │
│        (IPC tipado + zod)           ─ Tool registry (core)             │
│                                     ─ AbletonGateway (TCP client)      │
│                                     ─ Sample library (SQLite)          │
│                                     ─ Secrets (safeStorage)            │
└──────────────────────────────────────────────┬─────────────────────────┘
                                               │ JSON lines / TCP 127.0.0.1
┌──────────────── MCP server (stdio) ──────────┤
│  mismo Tool registry → mismo gateway         │
└──────────────────────────────────────────────┤
                                               ▼
                        ┌──────── Ableton Live ────────┐
                        │ Remote Script (Python)       │
                        │ socket thread → cola →       │
                        │ main thread → LOM            │
                        └──────────────────────────────┘
```

### Por qué Electron (y no Tauri)

El AI SDK, el SDK de MCP y el cliente TCP son librerías de Node. Con Electron todo corre
en el mismo runtime, sin sidecars ni Rust. El costo es un instalador más pesado (~100 MB),
y lo acepto. Si ves un motivo fuerte para otra opción, planteámelo en la Fase 0 antes de
decidir.

### Principio central: un único registry de tools

Cada tool se define **una sola vez** en `packages/core`:

```ts
interface ToolDefinition<I, O> {
  name: string;                 // snake_case, estable
  description: string;          // corta, orientada al LLM
  inputSchema: z.ZodType<I>;
  destructive: boolean;         // requiere confirmación del usuario
  handler: (ctx: ToolContext, input: I) => Promise<O>;
}
```

Dos adaptadores consumen ese registry, sin duplicar lógica (DRY):

- `toAiSdkTools(registry)` → tools para `streamText`.
- `registerMcpTools(server, registry)` → tools MCP.

### Estructura propuesta (monorepo con pnpm workspaces)

```
apps/
  desktop/                 # Electron: main, preload, renderer
packages/
  core/                    # dominio + aplicación (sin dependencias de infraestructura)
    domain/                # music theory, tipos (Note, Clip, Track...), puertos
    tools/                 # registry + definiciones de tools
    prompts/               # system prompt del productor (markdown)
  ableton-bridge/          # infra: cliente TCP, protocolo, reconexión
  llm/                     # infra: factory de providers (basado en Anexo A)
  sample-library/          # infra: indexador + SQLite
  mcp-server/              # adaptador MCP (stdio)
remote-script/
  [NombreRemote]/          # Python que corre dentro de Live
  tests/                   # pytest con fakes del LOM
protocol/
  schemas/                 # JSON Schema de cada comando (fuente de verdad TS ↔ Python)
docs/
  protocol.md
  manual-test-checklist.md
  install.md
```

**Puertos** (interfaces en `core/domain`) y sus implementaciones:

| Puerto | Implementación real | Fake para tests |
|---|---|---|
| `AbletonGateway` | `ableton-bridge` | `FakeAbletonGateway` en memoria |
| `SampleRepository` | `sample-library` (SQLite) | en memoria |
| `ModelProvider` | `llm` | modelo mock |

---

## 3. Componente A — Remote Script (Python, dentro de Ableton)

### Restricciones

- **Solo stdlib.** Ableton no instala paquetes de pip.
- Sintaxis compatible con **Python 3.7**. Live 11 usa un Python 3 más viejo que Live 12;
  verificá las versiones exactas. Esto excluye walrus (`:=`), `match` y genéricos como
  `list[int]` en anotaciones.
- Punto de entrada: `__init__.py` con `create_instance(c_instance)`, que devuelve una
  subclase de `ControlSurface`.
- **Nunca** debe crashear Live: `try/except` por comando, con el error devuelto como respuesta.

### Instalación (la hace la app; ver §4)

Se copia la carpeta a la User Library:

- Windows: `%USERPROFILE%\Documents\Ableton\User Library\Remote Scripts\[NombreRemote]`
- macOS: `~/Music/Ableton/User Library/Remote Scripts/[NombreRemote]`

Si la User Library está en otra ubicación (configurable en Live), la app deja elegir la
carpeta. Después el usuario la activa en **Preferences → Link, Tempo & MIDI → Control
Surface**.

### Servidor y threading (crítico)

- Socket TCP **solo en `127.0.0.1`**, puerto por defecto `9877`, configurable.
- Un thread de background acepta **múltiples clientes** (app + MCP a la vez).
- Formato: **JSON por línea** (newline-delimited).
- **El LOM no es thread-safe.** El thread del socket nunca toca el LOM:
  1. encola `(comando, Event, slot_de_resultado)`;
  2. el main thread de Live drena la cola, con un loop vía `schedule_message` o en
     `update_display`. Elegí el mecanismo y justificalo;
  3. el socket espera el `Event` con timeout (por ejemplo 10 s) y responde.
- Los comandos se ejecutan **serializados**, en orden de llegada.

### Protocolo (versionado)

```json
// request
{ "v": 1, "id": "uuid", "cmd": "create_midi_track", "params": { "index": -1, "name": "Bass" } }
// ok
{ "v": 1, "id": "uuid", "ok": true, "result": { "track_index": 4 } }
// error
{ "v": 1, "id": "uuid", "ok": false, "error": { "code": "NOT_FOUND", "message": "..." } }
```

- `hello` devuelve: versión de Live (major/minor/bugfix), versión del script, versión del
  protocolo y lista de `capabilities` detectadas.
- Códigos de error acotados: `BAD_REQUEST`, `NOT_FOUND`, `UNSUPPORTED`, `TIMEOUT`, `INTERNAL`.
- Token compartido opcional: la app genera un archivo con un token y el script rechaza
  conexiones sin ese token.
- Documentá todo en `docs/protocol.md` y en `protocol/schemas/*.json`.

### Diseño interno

- Registry `cmd → handler` (patrón Command/Strategy), con un módulo por área: `song.py`,
  `tracks.py`, `clips.py`, `devices.py`, `browser.py`, `mixer.py`, `arrangement.py`.
- Los handlers reciben `song` y `app` **inyectados**, nunca importan `Live` directamente.
  Así se testean con pytest usando fakes.
- **Undo:** cada comando que modifica algo se envuelve en un único paso de undo, si la API
  lo permite (`TODO(verify-lom)`). Así el usuario deshace la acción completa con un Ctrl+Z.
- Logging: `log_message` de Live más un archivo propio rotativo.

### Comandos v1 (mínimo viable)

**Lectura**

- `hello`
- `get_session_info`: tempo, compás, tracks (nombre, tipo, color, grupo, devices
  resumidos), escenas, track seleccionado.
- `get_track`
- `get_clip`
- `get_clip_notes`
- `get_device_parameters`: nombre, valor, min, max, si es cuantizado y valores posibles.

**Escritura**

- Generales: `set_tempo`, `set_time_signature`.
- Tracks: `create_midi_track`, `create_audio_track`, `create_return_track`,
  `rename_track`, `set_track_color`, `delete_track` (destructive).
- Clips: `create_midi_clip`, `add_notes`, `replace_notes` (con la API de notas extendida
  de Live 11+), `set_clip_loop`, `fire_clip`, `stop_clip`, `create_scene`, `fire_scene`.
- Devices: `load_browser_item` (instrumento, efecto o sample, por URI o búsqueda en el
  browser), `set_device_parameter` (validando rango y convirtiendo a valor real),
  `set_device_on`.
- Mixer: `set_volume`, `set_pan`, `set_send`, `set_mute`, `set_solo`, `set_arm`.
- Arrangement: `duplicate_clip_to_arrangement`.
- Automatización: envelopes de clip para un parámetro.
- `undo`.

**Capacidades dudosas.** Marcalas como `UNSUPPORTED` si no hay API confiable. **No uses
hacks de teclado o UI**; si hace falta, consultame primero.

- agrupar tracks;
- crear audio clips desde archivo en el arrangement;
- automatización del arrangement.

---

## 4. Componente B — App de escritorio (Electron)

### Stack

- Electron (última estable), **electron-vite**, React 19, TypeScript `strict`, Tailwind CSS.
- Estado de UI: Zustand (o lo más simple que alcance).
- Validación: **zod** en todos los bordes (IPC, protocolo, inputs de tools, settings).
- SQLite con `better-sqlite3` (módulo nativo: asegurate de que electron-builder lo
  recompile bien).
- Empaquetado con **electron-builder**: NSIS para Windows y DMG para macOS
  (x64 + arm64, o universal).

### Seguridad de Electron

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`.
- Preload con API mínima vía `contextBridge`, tipada, y validación con zod en el main.
- API keys guardadas con `safeStorage`. Nunca en texto plano y nunca en logs.
- Sin telemetría.

### Pantallas

**1. Onboarding (wizard)**

1. Detectar la User Library de Ableton, o pedirla con un selector de carpeta.
2. Botón **"Instalar Remote Script"**: copia los archivos y muestra el resultado.
3. Instrucciones para activarlo como Control Surface (con lugar para screenshots).
4. **"Probar conexión"**: hace `hello` y muestra la versión de Live y las capabilities.
5. Elegir proveedor y modelo de IA (ver pantalla 4).

**2. Chat (pantalla principal)**

- Sidebar con conversaciones, guardadas localmente.
- Respuesta en streaming. El razonamiento del modelo va colapsado ("Pensando…"), con
  opción de expandirlo.
- Cada tool call se muestra como **card**: nombre, argumentos, estado
  (pendiente/ok/error), resultado resumido y duración.
- Las tools `destructive` muestran botones **Aprobar / Rechazar** antes de ejecutarse. Usá
  el mecanismo de aprobación de tools del AI SDK si la versión instalada lo trae; si no,
  implementalo vos.
- Botón **Detener** (AbortController) y botón **Deshacer última acción** (`undo`).
- Toggle **"Planificar primero"**: para pedidos grandes, el agente propone un plan
  numerado y espera aprobación antes de ejecutarlo.

**3. Panel de estado del set** (lateral): conexión, versión de Live, tempo, lista de
tracks. Se refresca después de cada tool que modifica algo.

**4. Configuración de modelos**

- Selector de proveedor (Anthropic, OpenAI, Google, Groq, Ollama) y de modelo.
- Para **Ollama**: listar los modelos instalados con `GET http://localhost:11434/api/tags`,
  avisar si Ollama no está corriendo y permitir configurar el **tamaño de contexto**. Las
  definiciones de tools ocupan mucho, así que el default debería ser 16k o más.
- Selector de esfuerzo de razonamiento (según lo que soporte cada proveedor; ver Anexo A).
- Botón **"Probar"**: un prompt corto con una tool dummy para verificar que el modelo
  soporta tool calling.
- Mostrar el costo aproximado por millón de tokens cuando se conozca.

**5. Librería de samples**

- Agregar o quitar carpetas e indexarlas en segundo plano: path, nombre, duración y
  BPM/tonalidad **inferidos del nombre del archivo** con regex (`120bpm`, `Am`, `F#min`).
  Los tags salen de los nombres de carpeta.
- Búsqueda con filtros y preview de audio.
- La tool `search_samples` del agente consulta este índice.

**6. Quick Loop + Shuffle (sin IA)**

- Inputs: tempo, compases y categorías (drums, bass, melodic, fx), elegidas por tags o
  carpetas.
- "Generar" crea tracks y clips con samples elegidos al azar. "Shuffle" vuelve a sortear.
- Todo usa un **seed visible**, así un resultado se puede reproducir.
- La lógica de selección es **pura y testeada** (en `core`). Solo la ejecución usa el gateway.

**7. Integración MCP**

Muestra los comandos listos para copiar y registrar el servidor en Claude Code y en Codex,
más el estado de la conexión.

---

## 5. Capa de IA (agente)

### Providers

`packages/llm` expone una factory que se elige **en runtime desde la UI**:

```ts
createModel({ provider: 'ollama' | 'anthropic' | 'openai' | 'google' | 'groq', modelId, options })
```

Tomá como base el módulo del **Anexo A**. Hoy elige el modelo comentando líneas en tiempo
de compilación; acá tiene que ser un registry de datos: provider, modelId, label, nivel de
razonamiento soportado, precio y si soporta tools.

### Loop del agente

- `streamText` con las tools del registry y un límite de pasos (por ejemplo 20).
- **Siempre** leer el estado (`get_session_info`) antes de modificar algo.
- Si los argumentos de una tool son inválidos según zod, **no tirar excepción**: devolverle
  al modelo un error estructurado ("campo X inválido: esperaba Y") para que corrija y
  reintente. Esto es clave para modelos locales chicos.
- Historial persistido por conversación.

### Tools de alto nivel (importante para modelos chicos)

Además de las tools de bajo nivel, sumá tools **de dominio musical** que hagan la teoría y
las cuentas en código determinístico. Así el modelo no tiene que calcular números MIDI:

- `write_chord_progression({ track, key, scale, progression: ["i","VI","III","VII"], bars, voicing, rhythm })`
- `write_bassline({ track, followChordsFromTrack?, key, scale, pattern: "root" | "octaves" | "walking", bars })`
- `write_drum_pattern({ track, style: "house" | "trap" | "dnb" | "lofi" | ..., bars, swing, humanize })`
- `write_euclidean_rhythm({ track, pitch, pulses, steps, bars })`
- `transpose_clip`, `quantize_clip`, `humanize_clip`

La teoría musical va en `core/domain/music`: escalas, grados, acordes, nombre ↔ número
MIDI, mapa General MIDI / Drum Rack (C1 = 36), euclidiano y humanize. Todo con **tests
unitarios exhaustivos**.

### System prompt del productor

Va en `core/prompts/producer.md`, versionado:

- Rol: productor y asistente técnico. Breve y concreto.
- Reglas:
  - leer el estado antes de actuar;
  - preferir devices nativos de Ableton salvo que se pida otra cosa;
  - mantener todo editable;
  - nombrar y colorear tracks de forma consistente;
  - confirmar antes de borrar;
  - explicar en una línea qué hizo.
- Criterios de mezcla razonables: headroom en el master antes de masterizar, no saturar
  sends y gain staging.
- Si un plugin de terceros no expone el parámetro pedido, decirlo y no improvisar.

---

## 6. Componente C — Servidor MCP

- Usá `@modelcontextprotocol/sdk` con transporte **stdio**, sobre el **mismo registry** de tools.
- Distribución: va dentro de la app. Evaluá ejecutarlo con el binario de Electron en modo
  Node (`ELECTRON_RUN_AS_NODE=1`), así el usuario no necesita tener Node instalado, y
  compará con la alternativa de requerir Node. Proponé la opción en la fase correspondiente.
- Las tools `destructive` incluyen en su descripción que hay que pedir confirmación al
  usuario antes de usarlas.
- Este modo es la forma legítima de usar una suscripción de Claude Code o Codex: **no**
  reutilices tokens OAuth de suscripciones dentro de la app. En la app solo van API keys
  oficiales u Ollama.

---

## 7. Testing

- **core:** Vitest. Cubrí cada tool con `FakeAbletonGateway` y la teoría musical con casos
  de borde.
- **Contrato del protocolo:** los JSON Schemas de `protocol/schemas` se validan en los
  tests de TS **y** de Python (pytest), así ninguno de los dos lados puede divergir.
- **remote-script:** pytest con fakes de `Song`, `Track`, `Clip` y `Device`.
- **ableton-bridge:** tests contra un servidor TCP fake (reconexión, timeout, respuestas
  fuera de orden).
- **UI:** tests de componentes clave. Un smoke test con Playwright para Electron es
  opcional, más adelante.
- **Manual:** `docs/manual-test-checklist.md`, con pasos para probar con Live abierto
  (Live no se puede automatizar en CI).
- CLI de diagnóstico: `pnpm bridge:ping` y `pnpm bridge:call <cmd> <json>`.

---

## 8. Calidad, CI/CD y distribución

- ESLint + Prettier (TS) y ruff (Python). Typecheck estricto.
- **GitHub Actions:**
  - en cada PR: lint, typecheck y tests (TS + Python);
  - en cada tag `v*`: build en matriz `windows-latest` + `macos-latest`, que publica el
    `.exe` (NSIS) y el `.dmg` como artefactos de un release.
- **Firma de código:** sin certificados, Windows muestra SmartScreen y macOS bloquea con
  Gatekeeper. Dejá el pipeline preparado con variables de entorno para firmar y notarizar,
  sin que sea bloqueante. Documentá en `docs/install.md` cómo abrir builds sin firmar.
- Auto-update: fuera de alcance por ahora (YAGNI). Dejá anotado cómo se agregaría.

---

## 9. Fases

| Fase | Entregable | Definition of done |
|---|---|---|
| **0** | Plan, monorepo, lint, test, CI básico | `pnpm test` y `pytest` corren (aunque haya pocos tests); CI verde |
| **1** | Remote Script mínimo: `hello`, `get_session_info`, `set_tempo`, `create_midi_track`, `create_midi_clip`, `add_notes` + `bridge:ping` | Desde la terminal creo un track con notas en Live real; pytest verde |
| **2** | `core` + registry + gateway real/fake + factory de LLM + **agente en CLI** (sin GUI) | Por terminal le pido "creá un beat de 4 compases" con Ollama `gpt-oss` y con un modelo cloud, y funciona |
| **3** | App Electron: onboarding con instalador del Remote Script, chat en streaming, tool cards, aprobaciones, settings de modelos | El flujo completo funciona desde la GUI en Windows |
| **4** | Servidor MCP | Claude Code maneja Ableton con las mismas tools |
| **5** | Tools de devices/browser, mixer, arrangement, automatización y tools musicales de alto nivel | Checklist manual completo |
| **6** | Librería de samples + Quick Loop/Shuffle | Indexo una carpeta real y genero un loop reproducible por seed |
| **7** | Instaladores + release en CI | Descargo el `.exe` y el `.dmg` del release e instalo desde cero |

---

## 10. Restricciones finales

- No copiar nombre, logo, textos ni código de productos comerciales.
- Ningún dato sale de la máquina, salvo las llamadas al proveedor de IA que elija el usuario.
- Nunca loguear API keys, tokens ni contenido sensible.
- Si una decisión de esta spec te parece mala, **decímelo con argumentos** antes de
  implementarla. Prefiero discutirla a que la sigas a ciegas.

---

## Anexo A — Mi módulo actual de selección de modelos (AI SDK)

```ts
[PEGAR ACÁ EL ARCHIVO model.ts]
```

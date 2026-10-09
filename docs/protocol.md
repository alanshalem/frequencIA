# Protocolo app ↔ Remote Script (v1)

Fuente de verdad: [`protocol/schemas/`](../protocol/schemas). Los fixtures de
[`protocol/fixtures/`](../protocol/fixtures) los validan **ambos** lados (Vitest + ajv/zod
en TS, pytest + jsonschema/validador propio en Python). Si un lado diverge, el CI falla.

## Transporte

- TCP **solo en `127.0.0.1`**, puerto por defecto `9877` (configurable).
- Framing: **JSON por línea** (UTF-8, terminado en `\n`). Un mensaje = una línea.
  Máximo 1 MiB por línea (si se supera: `BAD_REQUEST` y se cierra la conexión).
- Hasta 8 clientes a la vez (app + servidor MCP + CLI).
- Dentro de una conexión, los requests se procesan de a uno. Entre conexiones, los comandos
  se ejecutan **serializados** en orden de llegada, en el main thread de Live. Igual, el
  cliente correlaciona respuestas por `id`.

### Threading en el Remote Script

```
thread de socket ──parse + auth──► CommandQueue ──(tick del main thread)──► Dispatcher ──► LOM
        ▲                                                                       │
        └──────────────────── respuesta (Event con timeout 10 s) ◄──────────────┘
```

- Los threads de socket **nunca** tocan el LOM: encolan y esperan.
- El main thread drena la cola (presupuesto de 50 ms por tick) desde:
  1. un timer nativo de Live a 20 ms, si existe (`Live.Base.Timer` o `MidiRemoteScript.Timer`);
  2. si no, un loop con `schedule_message(1, …)` que se reagenda en `finally`;
  3. y además `update_display`, como respaldo.
- En Live 12.4.1 con `_Framework`, los ticks del host corren a ~3 Hz: latencia mediana
  medida de ~330 ms por comando. El log del script registra el mecanismo usado y la
  mediana real del tick.
- `TIMEOUT` si el comando **no empezó** en 10 s: se cancela y está garantizado que no se
  ejecutó. Si ya estaba ejecutándose, el mensaje lo aclara ("may still complete").

## Sobre

```jsonc
// request (cliente → script)
{ "v": 1, "id": "uuid", "cmd": "create_midi_track", "params": { "index": -1, "name": "Bass" } }
// respuesta ok
{ "v": 1, "id": "uuid", "ok": true, "result": { "track_index": 4, "name": "Bass" } }
// respuesta error
{ "v": 1, "id": "uuid", "ok": false, "error": { "code": "NOT_FOUND", "message": "..." } }
```

| Campo    | Regla                                                                       |
| -------- | --------------------------------------------------------------------------- |
| `v`      | Entero `1`. Otra versión → `BAD_REQUEST`.                                   |
| `id`     | String de 1 a 64 caracteres, elegido por el cliente.                        |
| `cmd`    | `snake_case` (`^[a-z][a-z0-9_]*$`).                                         |
| `params` | Objeto JSON (puede ser `{}`).                                               |
| `result` | Cualquier valor JSON, obligatorio en respuestas ok (puede ser `null`).      |
| `id` err | `null` solo si el request no se pudo parsear y no había un `id` utilizable. |

No se admiten campos extra en el sobre. `NaN`/`Infinity` no son JSON válido y se rechazan.

## Códigos de error

| Código         | Cuándo                                                                      |
| -------------- | --------------------------------------------------------------------------- |
| `BAD_REQUEST`  | JSON inválido, sobre inválido, `params` fuera de schema, o estado inválido. |
| `NOT_FOUND`    | Comando desconocido o recurso inexistente (track, escena, clip…).           |
| `UNSUPPORTED`  | La versión de Live no expone una API confiable para lo pedido.              |
| `TIMEOUT`      | El main thread de Live no procesó el comando a tiempo (10 s).               |
| `UNAUTHORIZED` | Hay token configurado y la conexión no se autenticó.                        |
| `INTERNAL`     | Excepción inesperada. Live nunca crashea: se captura y se devuelve.         |

Los mensajes de `BAD_REQUEST` por params indican la ruta del campo, por ejemplo
`params.notes[3].pitch: must be <= 127`, para que un LLM pueda corregir y reintentar.

Del lado TS, `AbletonError` agrega `CONNECTION`, `INVALID_RESPONSE` y `ABORTED`.

## Configuración y autenticación

El instalador escribe `frequencia.json` junto al script (permisos `0600` en macOS):

```json
{ "port": 9877, "token": "<43 caracteres base64url>" }
```

- Sin archivo: puerto 9877 y sin token. Archivo inválido: el script **no arranca** (mejor
  eso que quedar abierto sin el token que el usuario configuró).
- Con token, **el primer request de cada conexión debe ser `hello` con `params.token`**.
  Cualquier otra cosa recibe `UNAUTHORIZED` y la conexión se cierra.
- Reinstalar conserva el token, así los clientes ya configurados siguen funcionando.
- La app, la CLI y el servidor MCP leen el mismo archivo.

## Comandos

Cada comando tiene su schema en `protocol/schemas/commands/<cmd>.schema.json`, con
`$defs.params` y `$defs.result`. Los comandos que modifican el set se envuelven en un único
paso de undo (si la API existe; ver `capabilities`).

| Comando             | Modifica | Params                                                            | Result                                                                           |
| ------------------- | -------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `hello`             | no       | `token?`                                                          | `live_version`, `script_version`, `protocol_version`, `capabilities`, `commands` |
| `get_session_info`  | no       | —                                                                 | tempo, compás, tracks, returns, escenas, track seleccionado                      |
| `set_tempo`         | sí       | `tempo` (20–999)                                                  | `tempo`                                                                          |
| `create_midi_track` | sí       | `index?` (−1 = al final), `name?`                                 | `track_index`, `name`                                                            |
| `create_midi_clip`  | sí       | `track_index`, `scene_index`, `length` (beats), `name?`, `notes?` | `track_index`, `scene_index`, `length`, `name`, `notes_added`                    |
| `add_notes`         | sí       | `track_index`, `scene_index`, `notes[]` (1–10000)                 | `added`                                                                          |
| `get_clip_notes`    | no       | `track_index`, `scene_index`                                      | `length`, `notes[]` (ordenadas por tiempo y pitch)                               |
| `undo`              | sí*      | —                                                                 | `undone` (false si no había nada para deshacer)                                  |

\* `undo` no se envuelve en su propio paso de undo. `create_midi_clip` con `notes` crea el clip
y agrega las notas en **un solo** paso: un patrón generado se deshace con un Ctrl+Z.

Nota de `add_notes`: `pitch` 0–127, `start_time` ≥ 0 y `duration` > 0 en beats, `velocity`
1–127 (default 100), `mute` (default false). Requiere la API extendida de notas (Live 11+);
si falta, `UNSUPPORTED`.

### Capabilities

| Capability       | Significa                                               |
| ---------------- | ------------------------------------------------------- |
| `extended_notes` | Existen `Clip.add_new_notes` y `MidiNoteSpecification`. |
| `undo_steps`     | Existen `Song.begin_undo_step` / `end_undo_step`.       |

Se detectan por presencia de la API (`hasattr`), no por número de versión.

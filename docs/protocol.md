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

| Comando                         | Modifica | Params                                                                                                                       | Result                                                                                    |
| ------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `hello`                         | no       | `token?`                                                                                                                     | `live_version`, `script_version`, `protocol_version`, `capabilities`, `commands`          |
| `get_session_info`              | no       | —                                                                                                                            | tempo, compás, tracks, returns, escenas, track seleccionado                               |
| `set_tempo`                     | sí       | `tempo` (20–999)                                                                                                             | `tempo`                                                                                   |
| `create_midi_track`             | sí       | `index?` (−1 = al final), `name?`                                                                                            | `track_index`, `name`                                                                     |
| `create_midi_clip`              | sí       | `track_index`, `scene_index`, `length` (beats), `name?`, `notes?`                                                            | `track_index`, `scene_index`, `length`, `name`, `notes_added`                             |
| `add_notes`                     | sí       | `track_index`, `scene_index`, `notes[]` (1–10000)                                                                            | `added`                                                                                   |
| `get_clip_notes`                | no       | `track_index`, `scene_index`                                                                                                 | `length`, `notes[]` (ordenadas por tiempo y pitch)                                        |
| `undo`                          | sí*      | —                                                                                                                            | `undone` (false si no había nada para deshacer)                                           |
| `rename_track`                  | sí       | `track_index`, `name`                                                                                                        | `track_index`, `name`                                                                     |
| `set_track_color`               | sí       | `track_index`, `color` (`#RRGGBB`)                                                                                           | `track_index`, `color` (Live lo ajusta a su paleta)                                       |
| `insert_device`                 | sí       | `track_index`, `device_name` (device nativo), `device_index?` (−1 = al final)                                                | `track_index`, `device_index`, `name`, `class_name`                                       |
| `browser_search`                | no       | `query`, `category?`, `limit?` (1–50)                                                                                        | `items[]` (`name`, `uri`, `category`, `path`, `is_device`), `complete`, `indexed`         |
| `load_browser_item`             | sí       | `track_index`, `uri`, `device_index?`                                                                                        | `track_index`, `loaded`, `device_index?`, `devices[]`                                     |
| `get_device_parameters`         | no       | `track_index`, `device_index`                                                                                                | `name`, `class_name`, `parameters[]` (`value`, `min`, `max`, `display`, `options?`, …)    |
| `set_device_parameter`          | sí       | `track_index`, `device_index`, `parameter_index` y `value` **o** `display_value`                                             | `name`, `value`, `display`, `previous_display`                                            |
| `set_device_on`                 | sí       | `track_index`, `device_index`, `on`                                                                                          | `device_index`, `name`, `on`                                                              |
| `delete_device`                 | sí       | track / return / master, `device_index`                                                                                      | `track_index`, `device_index`, `name`, `device_count`                                     |
| `set_time_signature`            | sí       | `numerator` (1–99), `denominator` (1, 2, 4, 8, 16)                                                                           | `numerator`, `denominator`                                                                |
| `set_playback`                  | no**     | `playing`                                                                                                                    | `playing`                                                                                 |
| `create_scene`                  | sí       | `index?` (−1 = al final), `name?`                                                                                            | `scene_index`, `name`                                                                     |
| `fire_scene`                    | no**     | `scene_index`                                                                                                                | `scene_index`                                                                             |
| `create_audio_track`            | sí       | `index?`, `name?`                                                                                                            | `track_index`, `name`                                                                     |
| `create_return_track`           | sí       | `name?`                                                                                                                      | `return_index`, `name`                                                                    |
| `delete_track`                  | sí       | `track_index`                                                                                                                | `deleted`, `track_count`                                                                  |
| `get_track`                     | no       | `track_index`                                                                                                                | `mixer`, `devices[]` (`is_on`), `clips[]`, `arrangement_clips[]`                          |
| `set_mixer`                     | sí       | uno de `track_index` / `return_index` / `master`; `volume?`, `pan?` (−1..1), `sends?`, `mute?`, `solo?`, `arm?`              | el mixer como lo muestra Live                                                             |
| `get_clip`                      | no       | `track_index`, `scene_index`                                                                                                 | loop, marcadores, `is_playing`, `note_count`                                              |
| `replace_notes`                 | sí       | `track_index`, `scene_index`, `notes[]` (0–10000)                                                                            | `removed`, `added`                                                                        |
| `set_clip_loop`                 | sí       | `track_index`, `scene_index`, `looping?`, `loop_start?`, `loop_end?`                                                         | `looping`, `loop_start`, `loop_end`, `length`                                             |
| `fire_clip` / `stop_clip`       | no**     | slot / `track_index`                                                                                                         | lo mismo                                                                                  |
| `duplicate_clip_to_arrangement` | sí       | `track_index`, `scene_index`, `time` (beats)                                                                                 | `start_time`, `end_time`                                                                  |
| `create_audio_clip`             | sí       | `track_index`, `file_path` (absoluta), `scene_index` **o** `time`                                                            | `name`, `length`                                                                          |
| `set_clip_envelope`             | sí       | slot, `parameter`, `points[]` (`time` + `value` o `display_value`), `step?`                                                  | `parameter`, `steps`, `first`, `last`                                                     |
| `clear_clip_envelope`           | sí       | slot, `parameter`                                                                                                            | `parameter`                                                                               |
| `load_sample`                   | sí       | `track_index`, `file_path` (absoluta), `one_shot?`                                                                           | `device_index`, `sample`                                                                  |
| `create_arrangement_clip`       | sí       | `track_index`, `time` (beats), `length`, `name?`, `notes?`; falla si se superpone con otro clip                              | `arrangement_index`, `start_time`, `end_time`, `name`, `notes_added`                      |
| `get_arrangement`               | no       | —                                                                                                                            | `song_length`, `current_time`, `loop`, `view`, `cue_points[]`, `tracks[].clips[]`         |
| `delete_arrangement_clip`       | sí       | `track_index`, `arrangement_index`                                                                                           | `deleted`, `start_time`, `end_time`                                                       |
| `set_arrangement`               | no**     | `view?`, `time?`, `loop_enabled?`, `loop_start?`, `loop_length?`, `back_to_arrangement?`                                     | `view`, `current_time`, `loop`                                                            |
| `set_device_parameters`         | sí       | track / return / master, `device_index`, `changes[]` (`parameter_index` o `names[]`, `value` o `display_value`, `optional?`) | `name`, `changed[]`, `skipped[]`                                                          |
| `set_sidechain`                 | sí       | `track_index`, `device_index`, `source_track_index` (null = apagado)                                                         | `name`, `source`, `enabled`                                                               |
| `get_meters`                    | no       | —                                                                                                                            | `is_playing`, `tracks[]` / `returns[]` (`level` 0..1), `master`                           |
| `get_session_audit`             | no       | —                                                                                                                            | `tracks[]`, `returns[]`, `master`: routing, mixer, `devices[]` (latencia), clips de audio |

\* `undo` no se envuelve en su propio paso de undo. \*\* El transporte y lanzar o parar clips
no entran en el historial de undo de Live.
`create_midi_clip` con `notes` crea el clip
y agrega las notas en **un solo** paso: un patrón generado se deshace con un Ctrl+Z.

Notas de devices y browser:

- `insert_device` usa `Track.insert_device` (Live 12); sin esa API responde `UNSUPPORTED` y el
  agente carga el device desde el browser.
- `display_value` es el texto que muestra Live ("800 Hz", "-6 dB", "Saw"). El script busca el
  valor con `str_for_value` (búsqueda binaria; en parámetros con opciones, por nombre).
  Parámetros deshabilitados o valores fuera de rango → `BAD_REQUEST`.
- El browser se indexa de a poco en el main thread cuando no hay comandos (5 ms por tick);
  `browser_search` avanza 0,3 s más antes de buscar. `complete: false` = todavía indexando.
  Se indexan instrumentos, drums, sounds y efectos; se baja a carpetas y devices, no a presets.
- `delete_device` borra un device (`Track.delete_device`, un paso de undo) en un track, return o
  master; `NOT_FOUND` si el índice no existe. Lo usa `remove_probes`.
- `load_browser_item` acepta `device_index` (posición deseada en la cadena; más allá del final =
  al final). Selecciona el device anterior (Live carga a su derecha) y, si el device cayó en otro
  lado, lo mueve con `Song.move_device` si existe (`TODO(verify-lom)`); el resultado trae la
  posición real en `device_index`, que puede diferir si Live no puede mover devices.
- `load_browser_item` selecciona el track y usa `browser.load_item`: el ítem reemplaza al
  instrumento si ya había uno (como al hacer doble clic en el browser).

Notas de mixer, clips y automatización:

- `set_mixer` resuelve todos los valores antes de aplicar: si uno es inválido no cambia nada.
  `volume` y los `level` de sends van como texto de Live ("-6 dB", "-inf dB"). El master no
  tiene mute, solo ni arm; los returns no tienen arm.
- `set_clip_loop` ordena los cambios para que Live los acepte (si el nuevo inicio queda
  detrás del fin actual, primero mueve el fin).
- `parameter` en las envolventes: `{device_index, parameter_index}` o `{mixer: "volume" |
"pan" | "send", send_index?}`. `set_clip_envelope` borra la automatización anterior y
  escribe escalones (`Envelope.insert_step(inicio, largo, valor)`, como los scripts de Push y
  Move): rampas lineales entre puntos y valor fijo antes del primero y después del último.
- `create_audio_clip` exige una ruta absoluta a un archivo que exista y un track de audio.
- `load_sample` usa el primer Simpler del track MIDI o inserta uno, y llama a
  `SimplerDevice.replace_sample(ruta)`; `one_shot` cambia `playback_mode` (1 = One-Shot).

Notas del Arrangement:

- Los comandos de clips existentes (`add_notes`, `get_clip_notes`, `replace_notes`,
  `get_clip`, `set_clip_loop`, `set_clip_envelope`, `clear_clip_envelope`,
  `duplicate_clip_to_arrangement`) aceptan `scene_index` (Session) **o** `arrangement_index`
  (posición en `Track.arrangement_clips`, ordenada por inicio). Pasar los dos o ninguno →
  `BAD_REQUEST`. `get_clip` devuelve los dos (uno en `null`).
- `create_arrangement_clip` usa `Track.create_midi_clip(inicio, largo)` y nunca pisa: si el
  lugar se superpone con un clip del track responde `BAD_REQUEST` sin tocar el set. Busca el
  clip nuevo por posición (`TODO(verify-lom)`: la doc no dice si lo devuelve).
- `delete_arrangement_clip` usa `Track.delete_clip(clip)`; mover un clip = copiarlo con
  `duplicate_clip_to_arrangement` (con `arrangement_index`) y borrar el original.
- `set_arrangement` cambia la vista (`Application.View.show_view('Arranger' | 'Session')`),
  la posición (`Song.current_song_time`), el loop (`loop`, `loop_start`, `loop_length`) y
  `back_to_arrangement` pone `Song.back_to_arranger = False` (los tracks que tocaban clips de
  Session vuelven al Arrangement). No son pasos de undo.
- La automatización de tracks en el Arrangement (lanes) no tiene API.
- `Clip.create_automation_envelope` falla en clips del Arrangement ("Not a session clip or
  parameter belongs to another track", Live 12.4.1). `set_clip_envelope` y
  `clear_clip_envelope` con `arrangement_index` rearman el clip pasando por Session, en un solo
  paso de undo: copia en un slot libre (o en una escena temporal) con las mismas notas
  (probabilidad, desvío de velocity), loop, nombre, color y las demás envolventes (leídas con
  `value_at_time` cada 1/16), escribe ahí, borra el original y pone la copia en el mismo lugar
  (varias copias si el clip repite su loop). La copia lleva la curva (verificado en 12.4.1: al
  reproducir, el fader se mueve), pero Live no deja leer envolventes de clips del Arrangement
  (`automation_envelope` devuelve None): el script recuerda las que escribió, por identidad del
  clip que dejó (`_live_ptr`). Si el usuario deshace, el clip es otro y esa memoria no vale.
  `kept_envelopes`: cuántas envolventes se conservaron, o null si el script no sabe qué curvas
  tenía el clip (hecho a mano, o después de un undo o de reiniciar Live). Clips de audio y loops que no arrancan en 0 o
  no entran un número entero de veces: `UNSUPPORTED`.

Notas de sound design y mezcla:

- `insert_device`, `get_device_parameters`, `set_device_parameter(s)` y `set_device_on` aceptan
  `track_index`, `return_index` o `master: true` (exactamente uno). En returns y master el
  resultado trae `track_index: null`.
- `set_device_parameters` resuelve todos los cambios antes de aplicar: un nombre se busca por
  alias (`names`, sin distinguir mayúsculas ni espacios repetidos; vale el primero que exista).
  Si un cambio no opcional falla, `BAD_REQUEST` y no se aplica ninguno; los opcionales que
  fallan van a `skipped`. En `insert_device`, `parameters` nunca hace fallar el comando (el
  device ya está insertado): lo que no se puede aplicar va a `skipped`.
- `set_sidechain` usa `available_input_routing_types` / `input_routing_type` del compresor
  (Compressor, Glue Compressor), elige el canal "Post FX" y prende `S/C On`
  (`TODO(verify-lom)`). La fuente se busca por el nombre del track.
- `get_meters` lee `Track.output_meter_level` (pico, 0..1). `balance_mix` lo trata como
  amplitud lineal (`TODO(verify-lom)`: calibrar la escala en Live).
- `get_session_audit` es de solo lectura (sin paso de undo) y no falla por atributos que falten:
  lo que esa versión de Live no expone vuelve `null`. Cada entrada (`kind`: `track|return|master`)
  trae `color`, `is_group`, `group_index`, `mute`/`solo` (null en el master), `input_routing` /
  `output_routing` (`type` y `channel` como `display_name`, vacío o "No Output" tal cual),
  `volume` / `pan` (`value` float del LOM + `display`), `sends[]` (`return_name`, `value`,
  `display`), `devices[]` (`is_on`, `latency_in_samples`, `latency_in_ms`: null si el device no
  los tiene) y los clips **de audio** de Session (`session_clips[]`, con `scene_index`) y
  Arrangement (`arrangement_clips[]`) con `file_path` y `sample_rate` (null si no están).
  Solo mira los devices de primer nivel (no entra en los chains de racks).
- Los nombres de parámetros de 25 devices nativos de Live 12.4.1 están en
  `packages/core/src/domain/sound/live-12.4.1-parameters.json`; las recetas se validan contra
  ese volcado en los tests.

Nota de `add_notes`: `pitch` 0–127, `start_time` ≥ 0 y `duration` > 0 en beats, `velocity`
1–127 (default 100), `mute` (default false). Requiere la API extendida de notas (Live 11+);
si falta, `UNSUPPORTED`.

### Capabilities

| Capability       | Significa                                               |
| ---------------- | ------------------------------------------------------- |
| `extended_notes` | Existen `Clip.add_new_notes` y `MidiNoteSpecification`. |
| `undo_steps`     | Existen `Song.begin_undo_step` / `end_undo_step`.       |
| `insert_device`  | Existe `Track.insert_device` (Live 12).                 |
| `browser`        | `Application.browser` está disponible.                  |
| `arrangement`    | Existe `Track.duplicate_clip_to_arrangement`.           |
| `audio_clips`    | Existe `ClipSlot.create_audio_clip` (Live 12).          |
| `clip_envelopes` | Existe `Clip.create_automation_envelope`.               |

Se detectan por presencia de la API (`hasattr`), no por número de versión.

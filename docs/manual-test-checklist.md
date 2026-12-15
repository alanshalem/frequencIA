# Checklist de pruebas manuales (con Live abierto)

Live no se puede automatizar en CI. **La mayoría de los ítems [LOM] los verifica
`pnpm live:check`**: hace cada cambio en el set, lo comprueba leyendo el estado y lo deshace
con `undo` (el set queda igual que al empezar). Lo que no se puede verificar así queda acá.

Cada `TODO(verify-lom):` del código tiene que tener un ítem en esta lista. Cuando se
verifica, se acota o se borra el TODO y se anota el resultado.

> Sin Live a mano, `pnpm fake-live` levanta el Remote Script real sobre fakes del LOM en
> el puerto 9877: sirve para probar la CLI y el agente, pero **no** reemplaza esta lista.

## Resultados

| Fecha      | Live         | Sistema    | Resultado                                                                                                                                                                                                                                                |
| ---------- | ------------ | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-10-08 | 12.4.1 Suite | Windows 11 | `live:check` 12/13 OK. Latencia mediana ~330 ms (tick del host a ~3 Hz con `_Framework`). Agente con `gpt-oss:20b`: beat house OK.                                                                                                                       |
| 2026-10-09 | 12.4.1 Suite | Windows 11 | `live:check` 42/42 con la Fase 8: parámetros por alias, devices en returns y master, automatización en clips del Arrangement (suenan las dos curvas), medidores; sidechain medido en 2 pasos de undo.                                                    |
| 2026-10-09 | 12.4.1 Suite | Windows 11 | `live:check` 36/36 OK con el Arrangement (5c) y `build_drum_rack`: crear, editar, copiar y borrar clips del Arrangement; superposición rechazada sin paso de undo vacío; vista, loop y posición (aplicados en el tick siguiente).                        |
| 2026-10-09 | 12.4.1 Suite | Windows 11 | `live:check` 34/34 (con `load_sample`). `e2e:quickloop` OK: Core Library indexada, preview, Quick Loop con seed reproducible y Shuffle.                                                                                                                  |
| 2026-10-09 | 12.4.1 Suite | Windows 11 | `live:check` 33/33 OK: mixer, escenas, transporte, loop, notas, envolventes, Arrangement, audio desde WAV, returns y borrar tracks. Lanzar una escena vacía no arranca el transporte.                                                                    |
| 2026-10-09 | 12.4.1 Suite | Windows 11 | `live:check` 20/20 OK (devices, parámetros, browser). Latencia mediana 63 ms con `Live.Base.Timer`.                                                                                                                                                      |
| 2026-10-09 | 12.4.1 Suite | Windows 11 | `live:check` hasta `rename_track` / `set_track_color` OK; latencia mediana 145 ms (tick 78 ms con `schedule_message`). `Live.Base.Timer` existe con firma `(callback, interval, repeat, start)`. Los pasos de devices quedaron sin correr (ver Fase 5a). |
| —          | 11.x         | —          | Pendiente (no hay Live 11 para probar).                                                                                                                                                                                                                  |

## Fase 1 — Remote Script

### Instalación y arranque

- [x] Live 12 escanea `User Library/Remote Scripts` **solo si la User Library está
      configurada** (Settings → Library). En una instalación nueva no lo está: elegila ahí
      y reiniciá Live. La carpeta `User Remote Scripts` de Preferences no sirve para scripts Python.
- [x] `pnpm remote:install`, reiniciar Live, Control Surface → **FrequencIA** (Input/Output: None).
- [x] **[LOM]** `_Framework` importa bien en Live 12.4.1 (`surface.py`).
- [ ] **[LOM]** Live 11: el script carga y `pnpm live:check` pasa.
- [x] `frequencia.json` y `logs/frequencia.log` en la carpeta del script; el log no tiene el token.

### Verificado con `pnpm live:check` (Live 12.4.1)

- [x] Versión, capacidades `extended_notes` y `undo_steps`.
- [x] 3 clientes en paralelo; token incorrecto → `UNAUTHORIZED`; `NOT_FOUND` / `BAD_REQUEST`.
- [x] **[LOM]** Un comando = un solo paso de undo (tempo, crear + renombrar track, clip, notas).
- [x] **[LOM]** `create_midi_track(-1)` agrega al final; `0` inserta primero.
- [x] **[LOM]** `MidiNoteSpecification(pitch=, start_time=, duration=, velocity=, mute=)` y
      `get_notes_extended(from_pitch, pitch_span, from_time, time_span)`.
- [x] **[LOM]** Latencia mediana < 500 ms: 63 ms con `Live.Base.Timer` (antes ~330 ms).

### Manual (no lo cubre `live:check`)

- [ ] **[LOM]** Crear un group con dos tracks: `get_session_info` devuelve `type: "group"` y el
      `group_index` correcto en los hijos (`lookup.py`: comparación de objetos del LOM).
- [ ] Seleccionar un track, un return y el master: `selected_track` cambia en cada caso.
- [ ] **[LOM]** Abrir otro set (File → Open) y repetir `pnpm bridge:call get_session_info`:
      refleja el set nuevo (`context.py`).
- [ ] Con Live minimizado, `pnpm bridge:ping` sigue respondiendo.
- [ ] Desactivar la Control Surface (None) y volver a activarla: el puerto se libera y vuelve.
- [ ] Cerrar Live con un cliente conectado: cierra normalmente, sin cuelgues.
- [ ] Puerto 9877 ocupado por otro proceso al abrir Live: la barra de estado muestra el
      error y Live sigue funcionando.

## Fase 8 — Groove, sound design y mezcla

Los cubre `pnpm live:check` (reinstalá el Remote Script y reiniciá Live antes):

- [x] **[LOM]** `insert_device` con `parameters` por alias (Wavetable `Flt 1 Freq`), un alias
      inexistente salteado y `set_device_parameters` estricto que no aplica nada si uno falla.
      Insertar con parámetros son 2 pasos de undo; el lote, 1.
- [x] **[LOM]** `Track.insert_device` en un return y en el master (y undo).
- [x] **[LOM]** `set_sidechain`: ruteo del Compressor desde otro track y `S/C On`, 2 pasos de
      undo. Live solo ofrece como fuente tracks que dan audio (un MIDI vacío no aparece).
- [x] **[LOM]** `get_meters` (`output_meter_level`). Falta calibrar la escala sonando.
- [x] **[LOM]** `get_session_audit`: `pnpm live:check` en un set con devices y clips de audio. Verificar
      qué atributos expone Live (`latency_in_samples`, `Clip.file_path`/`sample_rate`, routing
      `display_name`) y que lo que falta vuelve `null` sin error. Live 12.4.16: los cuatro existen
      (clip WAV 44.1 kHz → `sample_rate` 44100; Reverb/Delay → latencia 0).
- [x] **[LOM]** Automatización en un clip del Arrangement: pasa por Session, conserva notas,
      nombre y la envolvente anterior (`kept_envelopes` 0 → 1); al reproducir suenan las dos
      curvas; crear + dos curvas = 3 pasos de undo. Play arranca desde el marcador de inicio:
      para tocar desde un compás se arranca y después se salta.

Manual (con la app o Claude Code, idealmente con Claude):

- [ ] Escuchar un groove de techno con `techno_push` contra `straight`: los hats van atrás y
      los compases varían.
- [ ] `design_sound` rubber_bass + `add_effects` bass con sidechain_from el kick: el bajo
      bombea con el kick.
- [ ] `add_effects` reverb_return / delay_return en returns + sends, y master al final.
- [ ] `balance_mix` con un tema sonando: los faders quedan en un balance razonable
      (calibrar la escala del medidor si no).
- [ ] `add_transition` kick_out + snare_roll antes de un drop en el Arrangement.

## Fase 5c — Arrangement

Los cubre `pnpm live:check` (reinstalá el Remote Script con `pnpm remote:install` y reiniciá
Live antes; cerrá la app).

- [x] **[LOM]** `Track.create_midi_clip(inicio, largo)` crea el clip en el Arrangement; el
      script lo busca por posición (`TODO(verify-lom)` en `arrangement.py`: ¿lo devuelve?).
- [x] **[LOM]** Un clip superpuesto se rechaza sin tocar el set. Un comando que falla **no**
      deja un paso de undo vacío en Live 12.4.1 (`live:check` lo mide en cada corrida).
- [x] **[LOM]** `get_clip` / `replace_notes` / `duplicate_clip_to_arrangement` con
      `arrangement_index`; `Track.delete_clip`; undo de cada uno.
- [x] **[LOM]** `set_arrangement`: `show_view('Arranger')`, `loop_start` / `loop_length` /
      `loop`, `current_song_time`; el estado se restaura. `loop` y `current_song_time` se
      aplican en el tick siguiente (leerlos enseguida da el valor viejo): el comando informa
      lo pedido.

Manual (con la app o Claude Code):

- [ ] "Armá un tema con las escenas Intro, Build y Drop" → `arrange_scenes`, los clips quedan
      uno detrás del otro y `transport` play_arrangement lo reproduce desde el compás 1.
- [ ] "Armame un tema house en La menor: intro, build y drop de 8" → `compose_song` crea los
      tracks Drums, Bass, Chords y Riser con sus clips en el Arrangement, devuelve la seed y
      `transport` play_arrangement lo reproduce; repetir con la misma seed da las mismas notas.
- [ ] "Escribí un beat house en el compás 17 del Arrangement" → `write_drum_pattern` con
      `start_bar`; repetirlo en el mismo lugar falla con el aviso de superposición.
- [ ] "Mové el clip del compás 17 al 33" → copia + `delete_arrangement_clip` con aprobación.
- [ ] `back_to_arranger`: con un clip de Session sonando, play_arrangement devuelve el track
      al Arrangement (el botón "Back to Arrangement" se apaga).

## Fase 7 — Instaladores y release

- [x] `pnpm app:dist` arma `frequencIA-Setup-<versión>.exe` en Windows (NSIS, sin firmar).
- [x] La app empaquetada abre, carga las fuentes y el servidor MCP lista las tools desde el
      `app.asar` con `ELECTRON_RUN_AS_NODE` (`e2e/packaged.smoke.ts`), en Windows y en macOS (CI).
- [x] Release manual en CI (`workflow_dispatch`): `.exe` y `.dmg` arm64/x64, con smoke test.
- [ ] Tag `v0.1.0`: el release publica los instaladores.
- [ ] Instalar el `.exe` del release desde cero y abrir la app instalada.
- [ ] En una Mac: instalar el `.dmg` (clic derecho → Abrir la primera vez).

## Fase 6 — Librería de samples y Quick Loop

`pnpm --filter @frequencia/desktop e2e:quickloop` (Live abierto, sin IA): indexa la Core
Library de Ableton en una carpeta de datos aislada, busca y escucha un loop en la Librería y
genera un Quick Loop con seed fija; verifica en Live los tracks, el Simpler y el tempo, lo hace
sonar, prueba Shuffle y que la misma seed reproduzca el mismo loop. Al final borra lo creado.

- [x] **[LOM]** `load_sample`: `replace_sample` en un Simpler recién insertado (`live:check`).
      Live registra la carga del sample como un paso de undo aparte: son 2 Ctrl+Z.
- [x] Indexar una carpeta real y generar un loop reproducible por seed (`e2e:quickloop`, Core
      Library, seed 2026: kick/snare/hihat en Simpler + loop melódico; Shuffle y misma seed OK).
- [x] Indexar la Core Library (3567 archivos): ~2,7 s; reindexar sin cambios: ~0,2 s.
- [x] Preview de WAV y AIFF (Chromium no reproduce AIFF: main lo convierte a WAV en memoria).
- [x] Agregar y quitar carpetas en la Librería (`e2e:library`; el diálogo nativo se reemplaza
      en main por la carpeta elegida).
- [x] Desde el chat (Groq): "buscá un kick 808 en mi librería y cargalo en un track nuevo"
      (`e2e:library`).
- [ ] Desde Claude Code: `search_samples` lee el mismo índice mientras la app está abierta
      (`e2e:library --claude`).
- [x] **[LOM]** `build_drum_rack`: `RackDevice.insert_chain`, `DrumChain.in_note` y
      `Chain.insert_device("Simpler")` en Live 12.4.1; son 2 pasos de undo con 1 o 3 pads.
- [x] Quick Loop con el kit en un Drum Rack (`e2e:quickloop`, seed 2026).
- [ ] Chat: "armá un Drum Rack con samples de mi librería y un groove house" (`e2e:library`).

## Fase 4 — Servidor MCP

- [x] `pnpm test:interop`: un cliente MCP lanza el servidor por stdio (proceso hijo) y maneja
      el Remote Script Python: track, kit, beat y undo.
- [x] El bundle de la app (`out/main/mcp.js`) corre con `electron.exe` y
      `ELECTRON_RUN_AS_NODE=1`: 19 tools e instrucciones.
- [x] Claude Code (`claude -p`, Sonnet) contra Live 12.4.1: "creá un track para el bajo,
      Operator, filtro a 500 Hz, bajo de 2 compases i–VI en La menor" → 9 turnos, todo OK.
- [ ] Desde Ajustes: "Copiar comando", pegarlo en una terminal y usar Claude Code interactivo.
- [ ] Con la app instalada (Fase 7): el comando apunta a `frequencIA.exe` y a `mcp.js` dentro
      de `app.asar`, y funciona.
- [ ] App y Claude Code conectados a la vez: los dos ven los cambios del otro.

## Fase 5b — Mixer, clips, Arrangement y automatización

Los cubre `pnpm live:check` (cada paso se deshace). Verificado en Live 12.4.1: 33/33.

- [x] **[LOM]** `set_time_signature`, `create_scene` con nombre, `fire_scene` y `set_playback`.
- [x] **[LOM]** `set_mixer`: volumen "-6 dB" y paneo "25L" con `str_for_value`; send y mute; un
      paso de undo.
- [x] **[LOM]** `get_clip`, `set_clip_loop` (orden de loop_start / loop_end) y `replace_notes`
      (`remove_notes_extended`).
- [x] **[LOM]** `set_clip_envelope` / `clear_clip_envelope` (`automation_envelope`,
      `create_automation_envelope`, `insert_step`, `clear_envelope`).
- [x] **[LOM]** `duplicate_clip_to_arrangement` devuelve el clip nuevo con `start_time` /
      `end_time`.
- [x] **[LOM]** `fire_clip` / `stop_clip`.
- [x] **[LOM]** `create_audio_track` + `ClipSlot.create_audio_clip` con un WAV.
- [x] **[LOM]** `create_return_track` agrega un send a cada track; `delete_track` y undo.

Manual:

- [ ] Escuchar una automatización de filtro escrita con `write_clip_automation`: la rampa suena
      continua con resolución 1/16.
- [ ] `Track.create_audio_clip(ruta, posición)` en el Arrangement (¿devuelve el clip?:
      `TODO(verify-lom)` en `clips.py`).
- [x] En la app, pedir "borrá el track X": aparece la aprobación y "Rechazar" no borra nada
      (`pnpm app:e2e` con Groq, que también ajusta el mixer en una conversación de 3 mensajes).
- [ ] Armar un tema: escenas Intro / Drop con clips y `duplicate_clip_to_arrangement`.

## Fase 5a — Instrumentos y parámetros

Los cubre `pnpm live:check` (cerrá la app antes: el undo de Live es global y se mezcla con
los cambios de otros clientes):

- [x] **[LOM]** `rename_track` y `set_track_color` (Live ajusta el color a su paleta), un paso de undo cada uno.
- [x] **[LOM]** `Track.insert_device("Operator")` en Live 12 (`devices.py`). También lo usó la app
      en una sesión real (Operator, Analog, Wavetable, Saturator, Auto Filter, Drum Buss).
- [x] **[LOM]** `set_device_parameter` por valor y por texto de Live, con undo (Filter Freq:
      12.0 kHz → 206 Hz → "12.0 kHz").
- [x] **[LOM]** Parámetro con opciones por nombre (Algorithm: Alg. 1 → Alg. 2); `set_device_on`.
- [x] **[LOM]** Browser (8222 ítems indexados): `iter_children` / `is_loadable` / `uri` y `load_item` sincrónico
      (`browser_index.py`, `browser.py`).
- [x] **[LOM]** `Live.Base.Timer` con la firma posicional: tick de 31 ms, latencia mediana 63 ms.

Manual:

- [ ] Pedirle a la app "un bajo con Operator, filtro cerrado": carga, ajusta y el clip suena.
- [ ] Live 11: `load_instrument` cae al browser (`UNSUPPORTED` en `insert_device`).

## Fase 3 — App de escritorio

Verificado con `pnpm app:e2e` (Playwright sobre la app real, Live 12.4.1, Groq `gpt-oss-120b`):

- [x] Onboarding: detecta la User Library desde `Library.cfg` y que el script está instalado.
- [x] "Probar conexión" muestra la versión de Live y del script.
- [x] Groq: la API key se guarda cifrada y "Probar el modelo" confirma que usa tools.
- [x] Chat: crea un track y un beat; las tarjetas muestran estado, resumen, duración y el
      aviso (traducido) de que falta un instrumento.
- [x] El panel del set se actualiza después de cada tool que modifica (aparece el track nuevo).
- [x] "Deshacer el último cambio" revierte en Live, un paso por acción.

Manual:

- [ ] Ollama local (`gpt-oss:20b`) desde la GUI, con razonamiento visible ("Pensando…").
- [ ] "Detener" corta una respuesta larga y el turno no queda guardado a medias.
- [ ] "Planificar primero": el modelo propone un plan numerado y espera el OK.
- [ ] Reabrir la app: las conversaciones siguen en la barra lateral y se pueden retomar.
- [ ] Con Live cerrado, el panel muestra cómo conectarlo y se recupera solo al abrirlo.
- [x] Aprobación de tools destructivas: `delete_track` en `pnpm app:e2e` (rechazar no borra).

## Fase 2 — Agente por CLI

- [x] `pnpm agent "creá un beat de 4 compases"` con Ollama `gpt-oss:20b`: crea "Drums", escribe
      el patrón (un solo Ctrl+Z lo quita) y avisa que falta cargar un Drum Rack.
- [ ] Lo mismo con un modelo cloud (por ejemplo `--provider anthropic`, con `ANTHROPIC_API_KEY`).
- [ ] Chat interactivo (`pnpm agent`): `/deshacer` deshace en Live; Ctrl+C corta el turno.
- [ ] `pnpm agent --conversation <id>` retoma la conversación y el modelo recuerda el contexto.

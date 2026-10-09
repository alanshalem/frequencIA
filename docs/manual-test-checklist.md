# Checklist de pruebas manuales (con Live abierto)

Live no se puede automatizar en CI. Cada fase agrega acá los pasos para verificar a mano
lo que no cubren los tests. Anotá la versión exacta de Live (Help → About) al probar.

Cada `TODO(verify-lom):` del código tiene que tener un ítem en esta lista (marcado **[LOM]**).
Cuando se verifique, se borra el TODO del código y se anota el resultado acá.

> Sin Live a mano, `pnpm fake-live` levanta el Remote Script real sobre fakes del LOM en
> el puerto 9877: sirve para probar la CLI, pero **no** reemplaza esta lista.

## Fase 1 — Remote Script mínimo

Versión de Live probada: `____` · Sistema: `____` · Fecha: `____`

### Instalación y arranque

- [ ] Abrir Live una vez (crea la User Library), cerrarlo.
- [ ] `pnpm remote:install` muestra la carpeta `…/User Library/Remote Scripts/FrequencIA`.
- [ ] Abrir Live → Preferences → Link, Tempo & MIDI → Control Surface: elegir **FrequencIA**
      (Input y Output: None).
- [ ] **[LOM]** El script carga sin errores (`surface.py`: se importa `_Framework`). La barra de
      estado muestra `FrequencIA: escuchando en 127.0.0.1:9877`.
- [ ] Existe `FrequencIA/logs/frequencia.log` y **no** contiene el token.

### Conexión

- [ ] `pnpm bridge:ping` muestra la versión de Live, `extended_notes` y `undo_steps`.
- [ ] **[LOM]** Latencia de `bridge:ping` < 300 ms con Live en primer plano (`surface.py`:
      cadencia de `update_display`).
- [ ] **[LOM]** Repetir `bridge:ping` con Live minimizado / en segundo plano: sigue respondiendo.
- [ ] Dos terminales con `bridge:ping` a la vez: ambas responden.
- [ ] `pnpm bridge:ping --token incorrecto` → `ERROR UNAUTHORIZED`.

### Comandos

- [ ] `pnpm bridge:call set_tempo '{"tempo":124}'` → el tempo cambia a 124.
- [ ] **[LOM]** Un Ctrl+Z deshace el cambio de tempo en un solo paso (`dispatcher.py`: undo steps).
- [ ] **[LOM]** `pnpm bridge:call create_midi_track '{"name":"Bass"}'` crea el track **al final**
      y el `track_index` devuelto coincide (`tracks.py`: `create_midi_track(-1)`).
- [ ] `create_midi_track '{"index":0}'` lo inserta primero.
- [ ] `pnpm bridge:call create_midi_clip '{"track_index":N,"scene_index":0,"length":4}'` crea un
      clip de 1 compás (4/4).
- [ ] **[LOM]** `pnpm bridge:call add_notes '{"track_index":N,"scene_index":0,"notes":[{"pitch":45,"start_time":0,"duration":1},{"pitch":48,"start_time":1,"duration":1,"velocity":90}]}'`
      agrega las 2 notas con la velocity correcta (`clips.py`: kwargs de `MidiNoteSpecification`).
- [ ] **[LOM]** Un Ctrl+Z quita **todas** las notas agregadas por ese comando.
- [ ] `add_notes` sobre un track de audio → `BAD_REQUEST`; sobre un slot vacío → `NOT_FOUND`.

### Lectura del set

- [ ] **[LOM]** Crear un group con dos tracks adentro: `get_session_info` devuelve `type: "group"`
      y el `group_index` correcto en los hijos (`lookup.py`: igualdad `==` entre objetos del LOM).
- [ ] **[LOM]** Seleccionar un track, un return y el master: `selected_track` cambia en cada caso.
- [ ] Colores, mute/solo/arm y devices coinciden con lo que se ve en Live.

### Robustez

- [ ] **[LOM]** Abrir otro set (File → Open) y repetir `get_session_info`: refleja el set nuevo
      (`context.py`: el Song puede cambiar).
- [ ] Desactivar la Control Surface (None) y volver a activarla: el puerto se libera y vuelve.
- [ ] Cerrar Live con un cliente conectado: Live cierra normalmente, sin cuelgues.
- [ ] Ocupar el puerto 9877 con otro proceso antes de abrir Live: la barra de estado muestra
      el error y Live sigue funcionando.

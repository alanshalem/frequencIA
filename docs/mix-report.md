# Informe técnico de mezcla (`mix_report`)

Un QC técnico que acompaña el flujo de escuchar y decidir: audita el set de Live, mide el
audio exportado y devuelve hallazgos (severidad, dónde, evidencia, qué revisar) y qué cambió
desde el informe anterior. **Solo informa**: no mezcla ni arregla nada, y el texto dice
hechos y qué revisar, no órdenes. Está en la app, en `pnpm agent` y por MCP.

## Cómo se usa

`mix_report` acepta, todo opcional:

- `files`: rutas absolutas de stems o del bounce exportados (hasta 32).
- `reference`: ruta absoluta de un render de referencia; hace un null test de `files[0]` contra ella.
- `target`: `preset` (`streaming` -14, `apple` -16, `ebu_r128` -23, `atsc_a85` -24 LUFS) y/o valores propios
  (`lufs`, `lufs_tolerance`, `max_true_peak`, `sample_rate`, `bit_depth`).
- `set_name`: nombre del set. Live no lo expone: los informes con el mismo `set_name` se comparan entre sí
  (sin nombre se comparan los informes sin nombre).

Con Live conectado y sin archivos: solo auditoría. Sin Live y con archivos: solo mediciones.
Sin ninguno de los dos: error estructurado `MIX_REPORT_UNAVAILABLE`. Un archivo que falla
o un store que no guarda no tumban el informe: quedan en `notes`.

Cada informe se guarda como `<marca de tiempo>.json` y `.md` en:

| Entorno | Carpeta                                                                 |
| ------- | ----------------------------------------------------------------------- |
| App     | `<userData>/reports`                                                    |
| Agente  | `<dataDir>/reports` (junto a `conversations`)                           |
| MCP     | `<datos de la app>/reports` (o `FREQUENCIA_USER_DATA`), `--reports-dir` |

## Hallazgos y umbrales

| Área     | Regla                                                                                        | Severidad |
| -------- | -------------------------------------------------------------------------------------------- | --------- |
| clipping | muestras recortadas > 0                                                                      | error     |
| clipping | true peak > techo (default -1 dBTP, o `max_true_peak`)                                       | warning   |
| gain     | pico de muestra > 0 dBFS                                                                     | error     |
| gain     | pico de muestra ≥ -0.1 dBFS (a 0.1 dB de plena escala)                                       | warning   |
| phase    | correlación estéreo < 0                                                                      | error     |
| phase    | correlación < 0.3                                                                            | warning   |
| phase    | la suma mono pierde > 3 LU                                                                   | warning   |
| stereo   | \|L-R\| > 1.5 dB                                                                             | warning   |
| latency  | cada device encendido con `latency_in_samples` > 0, por track                                | info      |
| latency  | total por track distinto del más común entre tracks y returns                                | info      |
| format   | clip de audio con sample rate distinto de la mayoría de la sesión                            | warning   |
| format   | archivo con sample rate o bit depth distinto del objetivo; codec con pérdida (mp3, aac, ...) | warning   |
| format   | null test con sample rate, largo o canales distintos (residuo no confiable)                  | info      |
| routing  | track o return con salida vacía o "No Output"                                                | warning   |
| routing  | send > 0 hacia un return silenciado                                                          | warning   |
| routing  | device apagado en una cadena; grupo sin miembros                                             | info      |
| loudness | LUFS integrado fuera de objetivo ± tolerancia (default 0.5 LU; presets: 1, 1, 0.5, 2)        | warning   |

Los límites son estrictos: justo en el umbral no hay hallazgo (salvo el pico de -0.1 dBFS,
que sí avisa). La latencia es info porque Live la compensa en reproducción; importa al
monitorear o grabar. El objetivo de loudness se aplica a todos los archivos de `files`:
para stems no tiene sentido, pasá solo el bounce si querés ese chequeo.

## Qué cambió

Con un informe previo del mismo set, `changes` lista `new`, `resolved` y `worsened`
(antes/después). Un hallazgo empeora si sube de severidad o, con la misma, se aleja más del
límite. Los ids son estables (regla + dónde), así se comparan entre informes.

## Límites

- **Sin medición por plugin** salvo con la sonda en vivo (ver la sección siguiente): la API
  de Live no da la ganancia que sale de más ni los clips internos de un device. Sin sonda, el
  informe solo ve la auditoría y los archivos exportados.
- Los atributos del LOM que usa la auditoría (`latency_in_samples`/`latency_in_ms`, routing
  `display_name`, `Clip.file_path`/`sample_rate`) están verificados en Live 12.4.16. En una
  versión que no los tenga llegan como `null` y esas reglas no disparan. Master, returns y
  grupos lanzan `RuntimeError` al pedir clips: la auditoría los trata como sin clips.
- Un track MIDI sin instrumento sale con "No Output": no se reporta como ruteo perdido.
- Las mediciones de audio requieren `uv` (ver [`audio-analysis.md`](audio-analysis.md)).
- Los umbrales son criterios de QC, no reglas absolutas: decide el ingeniero.

## Sonda en vivo por plugin (Max for Live)

Mide qué hace **cada device** de un track con la señal: una sonda "FrequencIA Probe" (device de
Max for Live) antes y después de cada device. Requiere **Live Suite o el add-on Max for Live**.

### Cómo se usa

1. `pnpm remote:install` (o el paso "Instalar el Remote Script" del onboarding de la app) copia, además del Remote Script, `FrequencIA Probe.amxd` a
   `<User Library>/Presets/Audio Effects/Max Audio Effect/`. Live tiene que tener la User
   Library configurada (Settings → Library). Si el device no aparece en el browser de Live
   (Audio Effects → Max Audio Effect), reiniciá Live.
2. Poné a sonar el set (**Play**) con audio pasando por el track. Sin reproducir, `probe_chain`
   falla con `NOT_PLAYING` y pide apretar play sin tocar el set.
3. `probe_chain` (`track_index`, `seconds` 1–60, default 10): inserta N+1 sondas para N devices
   (una antes del primero, una después de cada device; cada inserción es un paso de undo),
   les pone un `probe_id` y el puerto UDP con `set_device_parameters`, escucha `seconds` y
   devuelve por device: ganancia entrada→salida en dB RMS, muestras recortadas que el device
   produce y el true peak máximo.
4. Las sondas quedan en el set: `remove_probes` las borra (todas las que se llaman
   "FrequencIA Probe" en tracks, returns y master, o solo las de un track con `track_index`;
   pide aprobación). Un nuevo `probe_chain` sobre el mismo track reemplaza las sondas anteriores.
5. Pasá `devices` de `probe_chain` como `probes` de `mix_report` para obtener hallazgos:

| Área     | Regla                                                            | Severidad |
| -------- | ---------------------------------------------------------------- | --------- |
| gain     | un device agrega más de 6 dB de nivel RMS (salida − entrada > 6) | warning   |
| clipping | la salida de un device recorta (                                 | x         | ≥ 1.0) y su entrada no recorta | error |

### Cómo funciona

El device pasa el audio sin tocarlo (`plugin~` → `plugout~`) y, en paralelo, un `gen~` mide
cada ~100 ms: pico de muestra, RMS, true peak aproximado, muestras con |x| ≥ 1.0 y correlación
L/R. Manda por `udpsend 127.0.0.1 <port>` el mensaje OSC
`/frequencia/probe <probe_id> <peak_db> <rms_db> <true_peak_db> <clipped> <correlation>`
(`i f f f i f`). `probe_id` y `port` son parámetros del device (`live.numbox`) que el Remote
Script fija. El oyente Node (`ProbeListener`, UDP de `node:dgram`, en `audio-analysis`) abre
un puerto libre en loopback la primera vez que se usa y decodifica OSC.

El `.amxd` se genera, nunca se edita a mano: `m4l/probe/patcher.json` (JSON de Max, legible
en git) → `node scripts/build-probe.mjs` → `m4l/probe/FrequencIA Probe.amxd` (determinista;
`--check` falla si quedó desactualizado; un test lo verifica y también el round-trip del
contenedor).

### Formato del contenedor .amxd

Little-endian, sin cifrar: `ampf` + u32 `4` + tipo (`aaaa` = Audio Effect; `iiii` instrumento,
`mmmm` MIDI); `meta` + u32 `4` + 4 bytes en cero; `ptch` + u32 largo + el JSON del patcher en
UTF-8 (terminado en `\n` y NUL). Fuentes:

- Ableton, `maxdevtools` (`maxdiff/amxd_textconv.py`): lee los campos `ampf`/`meta`/`ciph`/`ptch`
  como `4 bytes de tag + u32 little-endian de largo + datos`, los tipos de device
  (`aaaa`, `mmmm`, `iiii`, …) y que el JSON de `ptch` puede terminar en un byte 0:
  https://github.com/Ableton/maxdevtools/blob/main/maxdiff/amxd_textconv.py
- Cycling '74, referencia de `udpsend` ("Max messages … are serialized and sent over the
  network as OSC-compatible UDP packets"): https://docs.cycling74.com/max8/refpages/udpsend
- Los `.amxd` de fábrica de Live 12 Suite
  (`Resources/Builtin/Devices/Audio Effects/*/Ableton Folder Info/*.amxd`) empiezan con los
  mismos bytes `ampf 04000000 aaaa meta 04000000 00000000` (siguen con un chunk `ciph`
  porque están cifrados; el de FrequencIA no lo está).

### Límites

- Los valores se miden **al ritmo de bloque de Max** (≈100 ms por mensaje, en el hilo de audio
  y enviados desde el scheduler): son promedios/picos por ventana, no muestra a muestra. Un
  mensaje UDP perdido es una ventana sin dato (el `clipped` de esa ventana se pierde).
- El **true peak es aproximado**: sobremuestreo 4x con interpolación Catmull-Rom, no el filtro
  de ITU-R BS.1770; puede subestimar picos entre muestras de señales muy agudas.
- La ganancia compara el RMS medio (en potencia) de la sonda de entrada y la de salida durante
  los `seconds`: sin señal en la entrada no se calcula (`gain_db: null`). Un device con
  latencia o con efectos de tiempo (delay, reverb) puede desalinear las ventanas.
- Hace falta **Live Suite o Max for Live**, la User Library configurada y el set sonando. Mide
  un track por vez y solo devices de primer nivel (no entra en racks). Cada sonda agrega un
  device de Max al set (y algo de CPU) hasta que se borra.
- Placement: `load_browser_item` con `device_index` depende de `Song.move_device` (o de la
  selección de device) de la versión de Live; si no puede ubicar las sondas, `probe_chain` las
  borra y falla con `PROBE_PLACEMENT`, sin medir.

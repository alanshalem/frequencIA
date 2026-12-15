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

- **Sin medición por plugin** (ganancia que sale de más, oversampling, clips internos de un
  device): la API de Live no lo da; haría falta la sonda en vivo (S6, Max for Live), pendiente
  de decisión. El informe solo ve la auditoría y los archivos exportados.
- Los atributos del LOM que usa la auditoría (`latency_in_samples`/`latency_in_ms`, routing
  `display_name`, `Clip.file_path`/`sample_rate`) están verificados en Live 12.4.16. En una
  versión que no los tenga llegan como `null` y esas reglas no disparan. Master, returns y
  grupos lanzan `RuntimeError` al pedir clips: la auditoría los trata como sin clips.
- Un track MIDI sin instrumento sale con "No Output": no se reporta como ruteo perdido.
- Las mediciones de audio requieren `uv` (ver [`audio-analysis.md`](audio-analysis.md)).
- Los umbrales son criterios de QC, no reglas absolutas: decide el ingeniero.

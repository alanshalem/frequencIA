# Escuchar la mezcla (`analyze_mix`)

La API de Live **no puede renderizar audio**, así que el agente no oye el set. El flujo es:
el usuario exporta la mezcla (_File > Export Audio/Video_, WAV de preferencia) y le pasa la
ruta absoluta; el agente llama a `analyze_mix`, corrige el set con las tools de siempre,
pide otro export y vuelve a medir ("escuchar y corregir"). Está disponible en la app, en
`pnpm agent` y por MCP, como cualquier otra tool.

## Piezas

| Pieza                      | Qué hace                                                                                                                                                 |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `audio-analysis/`          | Proyecto Python (uv, 3.12; numpy, scipy, soundfile, pyloudnorm). CLI `analyze`. FFmpeg decodifica lo que no es WAV/FLAC/OGG/AIFF.                        |
| `packages/audio-analysis/` | Adaptador Node: `CliAudioAnalyzer` corre `uv run --project audio-analysis analyze <archivo> --json` y valida la salida. Falla con errores estructurados. |
| `packages/core`            | Puerto `AudioAnalyzer` (`ToolContext.audio`) y la tool `analyze_mix`. Nunca lanza; sin analizador contesta `AUDIO_ANALYSIS_UNAVAILABLE`.                 |

## CLI

```sh
cd audio-analysis
uv sync
uv run analyze mezcla.wav --json
uv run analyze mezcla.wav --target-lufs -14 --lufs-tolerance 0.5 --max-true-peak -1 --json
```

Exit code: `0` todos los chequeos pasan, `1` falló alguno (`failed_checks` y stderr lo
listan; las métricas igual salen), `2` entrada inválida (archivo inexistente o ilegible;
con `--json` stdout trae `{"ok": false, "error": {"code": "BAD_INPUT", ...}}`).

Métricas (`metrics`; `null` = no medible, por ejemplo LUFS de un silencio):

| Campo                | Significado                                                                                        |
| -------------------- | -------------------------------------------------------------------------------------------------- |
| `integrated_lufs`    | Sonoridad integrada (BS.1770 / pyloudnorm).                                                        |
| `loudness_range_lu`  | LRA (EBU 3342) con ventanas de 3 s; 0 si el audio dura menos de 3 s.                               |
| `true_peak_dbtp`     | Pico real, sobremuestreado 4x.                                                                     |
| `sample_peak_dbfs`   | Pico de muestra.                                                                                   |
| `clipped_samples`    | Muestras (todos los canales) con \|x\| ≥ 0.9999.                                                   |
| `dc_offset`          | Mayor media por canal, en escala -1..1.                                                            |
| `crest_factor_db`    | Pico / RMS.                                                                                        |
| `stereo_correlation` | Correlación L/R (1 = mono, -1 = fase invertida; mono = 1; canal mudo = `null`).                    |
| `band_energy`        | Fracción de energía en `sub` 20-60, `low` 60-250, `mid` 250-2k, `high_mid` 2-6k, `high` 6k-20k Hz. |
| `bpm`                | Estimación por autocorrelación del flujo espectral (60-200); `null` sin pulso.                     |
| `key`                | Tonalidad estimada (Krumhansl-Kessler) y confianza; es una estimación.                             |

Campos de QC (S3), también en `analyze`:

| Campo                        | Significado                                                                                                                                       |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `metrics.mono_compatibility` | LU que pierde la suma mono `(L+R)/2` respecto del estéreo (positivo = pérdida). Fase invertida total = 100; mono = 0; silencio = `null`.          |
| `metrics.lr_balance_db`      | Nivel RMS de L menos el de R, en dB (+1 = izquierda 1 dB más fuerte). Mono = 0; un canal mudo = `null`.                                           |
| `sample_rate`, `bit_depth`   | Frecuencia de muestreo y bits (`null` si no aplica, por ejemplo mp3).                                                                             |
| `subtype`, `codec`           | Subtipo de libsndfile (`PCM_24`, `FLOAT`...) y códec (`pcm`, `pcm_float`, `flac`, `vorbis`, `opus`, `mp3`; vía FFmpeg se deduce de la extensión). |

### `analyze-batch` (stems)

```sh
uv run analyze-batch kick.wav bass.wav vocal.wav --json
```

Devuelve `{"ok": true, "results": [...]}` con un resultado por archivo y en el mismo orden:
el mismo reporte de `analyze` (sin chequeos) o `{"ok": false, "file", "error": {"code": "BAD_INPUT", ...}}`
para el que falló. Exit `0` si al menos un archivo se analizó; `2` solo si todos son entrada
inválida (stdout trae `ok: false`, `error` y `results`).

### `null-test` (export vs. referencia)

```sh
uv run null-test referencia.wav export.wav [--offset-samples 100] --json
```

Resta B de A tras igualar la ganancia (mínimos cuadrados) y mide el residuo. Sin alineación
de tiempo salvo `--offset-samples N` (positivo: B llega N muestras tarde; negativo: A). Se
compara el tramo común. Campos: `residual_dbfs` (RMS; piso −200; idénticos ≤ −120),
`residual_peak_dbfs`, `gain_db`, `compared_samples`, `offset_samples`, `sample_rate_a/b`,
`sample_rate_differs`, `length_a_samples`, `length_b_samples`, `length_differs`,
`channels_differ`. Si el sample rate o los canales difieren no son comparables: los tres
valores de nivel/ganancia salen `null`. Exit `0`, o `2` si un archivo no se puede leer o el
offset no deja muestras en común.

El adaptador Node expone `analyzeBatch({ filePaths })` y `nullTest({ filePathA, filePathB,
offsetSamples? })` en `CliAudioAnalyzer`; `analyze` sigue devolviendo exactamente los campos
de antes.

Chequeos (`checks`): `target_lufs` (|LUFS − objetivo| ≤ tolerancia, 0.5 por defecto) y
`max_true_peak` (true peak ≤ techo). Sin flags no hay chequeos y el exit code es 0.

Nota: un seno a fondo de escala en **un** canal (o mono) mide ≈ −3.0 LUFS; el mismo seno en
ambos canales suma energía y mide ≈ 0 LUFS.

## Tests reproducibles

```sh
pnpm py:audio-test        # pytest: fixtures sintéticas con seed fijo, generadas en el test
pnpm py:audio-lint        # ruff
pnpm test                 # vitest: analyze_mix con un puerto falso; adaptador con un runner falso
```

Cada test de la CLI afirma exit code y JSON ("este bounce debe quedar en −14 LUFS ±0.5").

## Requisitos y límites

- uv en el `PATH` (la primera ejecución instala las dependencias de Python) y FFmpeg para
  mp3/m4a. Sin uv, `analyze_mix` devuelve `ANALYZER_UNAVAILABLE`.
- El adaptador usa la carpeta `audio-analysis/` del repositorio; una app empaquetada debe
  pasar su propia ruta (`projectDir`, o `--audio-project` en el servidor MCP).
- `analyze_mix` no está en el set compacto de tools (proveedores con poco contexto).
- Pendiente (fuera de esta feature): mandar el audio a un modelo que lo escuche.

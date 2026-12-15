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

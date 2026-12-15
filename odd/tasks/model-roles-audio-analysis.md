# Model roles + audio analysis ("the agent listens")

Cut token cost by giving each agent role its own model, and let the agent judge a rendered mix
with reproducible audio metrics. Branch `feat/model-roles-audio-analysis` (from `feat/full-songs`).

## Specs

- **S1 — scope (user, verbatim).** "Haz 1, 2 ... haz tambien 3. Osea, haz todo." Items 1 and 3
  of the agreed proposal, verbatim:

  > **frequencIA** hoy usa **un solo modelo** para todo el agente. [...]
  >
  > - **Planificar** (armar la canción, decidir la estructura): Sonnet u Opus con esfuerzo medio.
  > - **Ejecutar las herramientas** (llamar a Ableton y corregir errores): Haiku o `gpt-oss` local, que es donde se van más tokens.
  > - **Compactar el historial**: Haiku.
  > - Además conviene activar el **prompt caching** del prompt de sistema y del listado de herramientas.

  > 1. **Que el agente "escuche" la mezcla**: exportar el audio desde Live y analizarlo en Python (`librosa` o `pyloudnorm` + FFmpeg): loudness en LUFS, true peak, recortes, balance espectral, tonalidad y BPM. Los números y el audio van a un modelo que entiende audio, y vuelve una devolución de mezcla.
  > 2. **Pruebas reproducibles**: tests con archivos de audio de referencia (por ejemplo, "este bounce debe quedar en -14 LUFS ±0.5").

- **S2 — model roles.** Roles `planner`, `executor`, `compactor`, each an optional
  `{provider, modelId, effort}` in the model settings. An unset role uses the main model, so
  existing configs behave exactly as before. The agent uses `planner` for the first step of a
  user turn (deciding the plan), `executor` for the following tool-calling steps, `compactor` for
  history summarization if the agent compacts history (if it does not, document that and keep the
  role unused). Settings UI lets the user pick a model per role; `pnpm agent --help` documents any
  new flags.
- **S3 — prompt caching.** For Anthropic models, mark the system prompt and the tool list as
  cacheable (AI SDK `providerOptions.anthropic.cacheControl` or equivalent for the installed AI SDK
  version). No behavior change for other providers. Test asserts the option is present for
  Anthropic and absent for others.
- **S4 — audio analysis CLI.** New Python project `audio-analysis/` (uv, Python 3.12; numpy,
  scipy, soundfile, pyloudnorm; FFmpeg for non-WAV input). `analyze <file> [--target-lufs N]
[--lufs-tolerance N] [--max-true-peak N] --json` prints metrics: integrated LUFS, loudness
  range, true peak dBTP (4x oversampled), sample peak dBFS, clipped samples count, DC offset,
  crest factor, stereo correlation, band energy balance (sub/low/mid/high-mid/high), BPM estimate,
  key estimate. Exit code 0 = all checks pass, 1 = a check failed (list which), 2 = bad input.
- **S5 — reproducible tests (S1 item 2).** pytest with deterministic synthetic fixtures generated
  in the test (seeded): e.g. a full-scale 997 Hz stereo sine reads about -3.0 LUFS; a clipped
  signal reports clipped samples; a 120 BPM click reports 120 ± 1 BPM; a check "-14 LUFS ±0.5"
  passes and fails on the right fixtures. Each test asserts exit code and JSON output.
- **S6 — agent tool `analyze_mix`.** Tool in the core registry (never throws, structured error)
  taking the path of an audio file the user exported from Live (Live's API cannot render audio:
  say so in the tool description and the producer prompt). Core gets the analysis through an
  injected port; the Node adapter runs the CLI. The producer prompt explains how to turn metrics
  into concrete mix feedback and fixes ("listen and correct" loop). Available through MCP like
  every tool. Docs: README + `docs/`.
- **S7 — follow-up candidates (not in this feature, from reference reels):** sending the audio
  itself to an audio-capable model; Splice/sample-folder browsing; editing existing sets.

## Tasks

- T1 — S2, S3 — worker — commit: 3fda30d (155 focused tests pass; compactor role unused: history compaction is deterministic)
- T2 — S4, S5, S6 — worker + parent wiring — commit: d9ae9cf (893 TS tests, 38 pytest, real-CLI smoke exit 0/1/2; CI job and packaged app not run)

## Log

- L1 (user, 2026-12-14): "No, no es para micro1 que es proctored, es para practicar para micro1,
  asi que necesito ayuda con eso... Haz 1, 2 (...) haz tambien 3. Osea, haz todo. Te paso unos
  reels de referencia [9 Instagram URLs of @smylzmusic] ok?"
- L2 (evidence): reel analysis from captions/comments only (videos unavailable). Competitor
  claims: text brief to Live session, own sample folders, sidechain/returns/basic master, an
  unverified "listen-and-correct round"; users ask "Able to hear?" unanswered. Supports S6.
- L3 (evidence): S5 deviation: the 997 Hz full-scale sine reads -3.05 LUFS only in one channel/mono;
  in both channels it reads about -0.04 LUFS (pyloudnorm sums channels). Tests assert both.

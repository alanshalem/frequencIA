# Technical mix report: session audit + measurements + findings report

A technical QC companion for a mixing engineer: it audits the Live session and measures exported
audio, then reports technical problems (severity, where, evidence, what to check) and what changed
since the previous report. It never mixes or fixes anything by itself. Branch `feat/mix-report`
(from `feat/model-roles-audio-analysis`).

## Specs

- **S1 — scope (user, verbatim).**

  > LO QUE PODRIA ESTAR BUENO ES ALGO TECNICO QUE ACOMPANIE EL WORKFLOW DE ESCUCHAR, ANALIZAR Y
  > USAR EL CRITERIO, [...] COMO QUE LA PERSONA QUE LA USE SE PUEDA DEDICAR SOLAMENTE COMO A
  > ESCUCHAR EL AUDIO Y RESOLVER LOS PROBLEMAS Y MEZCLARLO CREATIVAMENTE, Y EN BASE A ESA MEZCLA
  > RECIVA ALGO ASI COMO UN INFORME DE LOS PROBLEMAS QUE ESTA TENIENDO EL TRACK, COMO UN REPORTE
  > POR EJEMPLO, SI VOS VAS LABURANDO UNA MEZCLA QUE TE DIGA POR EJEMPLO SI EL PROCESO QUE VOS
  > HICISTE TE ESTA DANDO MAS LATENCIA, O SI TE ESTA JODIENDO CON EL BALANCE ESTEREO, LA
  > CANCELACION, SI TE CAMBIA EL FORMATO, TODOS LOS PROBLEMAS TECNICOS QUE PUEDEN SUCEDER EN UNA
  > MEZCLA.

  And (Agustín, quoted by the user): "que un plugin este largando mas ganancia de la que le entra,
  o que este generando clips digitales, o que haya un oversampling", "que sirva para que un
  ingeniero de mezcla pueda identificar problemas que no son evidentes", "algo que ayude a los
  procesos profesionales, sin reemplazarlos". Decision: "Informe técnico de mezcla (Recomendado)".

- **S2 — session audit command `get_session_audit`** (protocol v-next, read-only, no undo step).
  For every track, return track and master: index, kind (`track|return|master`), name, color,
  group index, mute/solo, input and output routing (display names; empty/"No Output" kept as is),
  numeric mixer values (volume and pan as LOM floats plus display string, sends as floats per
  return), devices (name, class_name, is_on, `latency_in_samples` and `latency_in_ms` when the LOM
  object has them, else null), and audio clips in session and arrangement (name, `file_path`,
  `sample_rate` when available, else null). Attributes missing on a Live version return null, never
  an error. Full end-to-end: JSON schema + fixtures, Python handler + fake LOM + pytest, TS
  mirror/gateway/fake gateway + contract test, `live:check` case, `docs/protocol.md`.
- **S3 — audio measurements for QC (Python CLI).** Extend `audio-analysis`:
  - `analyze` adds `mono_compatibility` (loudness drop in LU of the mono sum vs stereo) and
    `lr_balance_db` (L minus R loudness), and `sample_rate`, `bit_depth`/`subtype`, `codec`.
  - New `analyze-batch <files...> --json` returning one result per file (stems), exit 2 only when
    every file is bad input; per-file errors reported in the JSON.
  - New `null-test <a> <b> --json`: residual level in dBFS after aligning gain-matched signals
    (no time alignment beyond an optional `--offset-samples`); reports `residual_dbfs` and whether
    files differ in sample rate/length. Used to verify an export vs a reference render.
  - Deterministic seeded pytest fixtures for each metric (e.g. out-of-phase stereo: mono drop very
    large; identical files: residual at or below -120 dBFS; 1 dB louder left: balance ~ +1 dB).
- **S4 — report rules (pure TS in core).** `buildMixReport({ audit?, analyses?, target? },
previous?)` returns findings `{ id, severity: 'error'|'warning'|'info', area:
'gain'|'clipping'|'stereo'|'phase'|'latency'|'format'|'routing'|'loudness', where: {track?,
device?, file?}, evidence, check }` and, when `previous` is given, `changes` (new, resolved,
  worsened with before/after). Rules, each with its own test:
  - clipping: clipped samples > 0 or true peak > target max true peak (default -1 dBTP);
  - gain staging: stem/track peak above 0 dBFS or sample peak within 0.1 dB of full scale;
  - stereo/phase: correlation < 0 (error) or < 0.3 (warning); mono drop > 3 LU; |L-R| > 1.5 dB;
  - latency: device with latency_in_samples > 0 listed per track; total per track; info when a
    track's total differs from others by > 0 (PDC hides it in playback but it affects live
    monitoring/recording);
  - format: audio clips whose sample rate differs from the session majority; files with
    different rate/bit depth from the delivery target; lossy codec in a stem;
  - routing: track with "No Output" / empty output, send > 0 to a muted return, disabled device
    in a chain (info), group with no members;
  - loudness: integrated LUFS out of target ± tolerance (targets: streaming -14, Apple -16, EBU
    R128 -23, ATSC A/85 -24; custom allowed).
    Wording states facts and what to check, never "fix it this way" as an order: the engineer
    decides.
- **S5 — agent tool `mix_report` + persistence.** Core tool (never throws) taking optional
  `files` (stems/bounce absolute paths), optional `reference` (for null test vs `files[0]`) and
  `target`; it reads the audit through the gateway when Live is connected, analyses files through
  the audio port, builds the report, saves it as JSON + Markdown through an injected report store
  port (default: `<user data or ~/.frequencia>/reports/<timestamp>.{json,md}`), and diffs against
  the last saved report for the same Live set name. Wired in agent CLI, desktop chat and MCP.
  Producer prompt: when asked for a technical review, call `mix_report`, present findings by
  severity, never change the set unless the user asks. Docs: `docs/mix-report.md` + README.
- **S6 — live per-plugin probe (Max for Live).** User has Live 12 Suite (confirmed: process
  "Ableton Live 12 Suite.exe", 12.4.16). A Max audio effect "FrequencIA Probe" (.amxd generated
  from a checked-in patcher JSON by a script, never hand-edited binary) passes audio through
  unchanged and sends, over UDP to 127.0.0.1 on a configurable port, about 10 times per second:
  probe id, sample peak dBFS, RMS dBFS, an approximate true peak (4x oversampled peak), clipped
  sample count (|x| >= 1.0) since the last message, and L/R correlation. A Node `ProbeListener`
  (packages/audio-analysis or a new package) decodes the messages. A core tool `probe_chain`
  inserts a probe before and after each device of one track (one undo step per insert, all
  removable with `remove_probes`), listens for N seconds while the set plays, and reports per
  device: gain in vs out (dB), clipped samples produced, true peak; `mix_report` gains optional
  probe results with rules "device adds > 6 dB", "device output clips while its input does not".
  Loading the probe needs a browser item: the .amxd is installed into the User Library
  (`pnpm remote:install` copies it to Presets/Audio Effects/Max Audio Effect) and found with
  `browser_search`. Verified only against real Live; tests cover the generator, the message
  decoder and the tool with fakes.

## Tasks

- T1 — S2 — worker — commit: 0f8a382 (571 pytest, 723 bridge+core tests; LOM names unverified in real Live)
- T2 — S3 — worker — commit: ba8a60b (68 pytest, 20 adapter tests)
- T3 — S4, S5 — worker — commit: ceb45cb (991 tests; desktop wiring typecheck only)
- T4 — S6 — worker + parent fixes — commits: 9095770, 765f9dd, 571ccbb, 9992cac, 3e519d6, 0bc5fb3 (verified in Live 12.4.16, see L4)

## Log

- L1 (user, 2026-12-14): WhatsApp thread with Agustín Buaon (AAF/OMF export, Ableton version
  converter ideas) ending in the S1 quote; user chose "Informe técnico de mezcla (Recomendado)".
- L2 (evidence, explore): existing reads `get_session_info`, `get_track`, `get_device_parameters`,
  `get_meters`; no routing read, no clip file_path/sample_rate read, mixer values only as display
  strings, no return/master mixer detail. LOM documents `Device.latency_in_samples/latency_in_ms`,
  `Clip.file_path/sample_rate`, `Track.output_meter_left/right`. No path-based .amxd loading:
  only browser items by uri.
- L3 (verification, 2026-12-14): Live had no User Library configured (Library.cfg <UserLibrary />,
  log "Skipping SEnsureVersionedUserLibAFIExists - \"\" is empty"); Remote Script copied to
  C:\\ProgramData\\Ableton\\Live 12 Suite\\Resources\\MIDI Remote Scripts. Real Live found a bug: master,
  returns and groups raise RuntimeError on clips (fixed 2bd72da). live:check: all OK. Verified
  latency_in_samples, routing display_name, Clip.file_path and sample_rate (44100). MIDI tracks
  without instrument report "No Output" (rule fixed b60f099). User has Live 12 Suite.
- L4 (verification, 2026-12-14, Live 12.4.16 Suite, Max 9.1.5): the generated .amxd loads as
  `MxDeviceAudioEffect`. Real-Live fixes: GenExpr functions must precede declarations (Max error
  "declaration missing arguments or semicolon"); undoing a just-loaded, broken Max device crashed
  Live (`ADeleteAction::Do`) → wait 1.5 s and delete explicitly; loaded device detected by live
  object identity (wrappers are not unique); Max for Live int parameters span 0..255 (probe_id int,
  port float); browser search indexes the User Library. live:check all OK. End to end: Utility
  +12 dB measured +11.95 dB; +30 dB measured +29.95 dB, 180398 samples over full scale produced
  by the device, input clean; probes removed and set unchanged.

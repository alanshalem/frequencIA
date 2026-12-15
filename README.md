# frequencIA

**An AI producer for Ableton Live 11/12 that edits your real, editable set: MIDI, devices and mixer, never bounced audio.** It also ships a reproducible audio-analysis CLI (LUFS, true peak, clipping, spectrum, BPM, key) and a technical mix report, all in one TypeScript + Python monorepo.

Ask in plain language ("compose a 32-bar house track in A minor at 124 BPM") and the agent reads the set, calls typed tools over a local TCP protocol, and changes Live. Every command is one undo step.

> Educational, personally built project. See [`SPEC.md`](SPEC.md) for the original spec (written in Spanish; the in-depth docs under [`docs/`](docs) are in Spanish too).

![Chat view: the compose_song tool card next to the live session panel](docs/images/chat-compose-song.png)

_The desktop app: a tool card for `compose_song` (3 sections, 8 clips, seed 1234) and the session panel (tempo, tracks, devices). Screenshots are taken against `pnpm fake-live`, the real Remote Script running on a fake Live Object Model, so no Ableton license is needed to reproduce them. The `compose_song` result is a real tool run against that fake; the conversation around it was loaded as a saved chat, not generated live by a model._

|                                                                                             |                                                                                  |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| ![Tool card details with the exact arguments and result](docs/images/tool-card-details.png) | ![Quick Loop: random ideas from your samples, no AI](docs/images/quick-loop.png) |
| Every tool call is inspectable: exact arguments and result.                                 | Quick Loop: seeded random loops from your sample library, no AI.                 |

![The same chat view in Spanish](docs/images/chat-es.png)

_The UI is bilingual (English / Spanish, switchable in Settings)._

## Features

- **Ableton agent with 46 typed tools** (zod schemas, never throw: invalid input comes back as a structured error so the model can retry). Tracks, clips, notes, devices and parameters, mixer (dB / pan as Live shows them), automation inside clips, Session and Arrangement, browser and sample loading, undo.
- **`compose_song`**: a whole song in one call (sections, variations, fills, risers), one MIDI track per part with its sound. Seeded: same seed, same song.
- **Deterministic music theory in code**: drum grooves with swing and ghost notes, chord voicings with voice leading, bass patterns that follow chords. The model picks style and key; it never computes MIDI numbers.
- **Audio analysis CLI (Python)** with CI-friendly exit codes: integrated LUFS, loudness range (LRA), true peak (4x oversampled), sample peak, clipped samples, DC offset, crest factor, stereo correlation, mono compatibility, L/R balance, per-band energy, BPM and key estimate. Exit `0` all checks pass, `1` a check failed, `2` bad input. Also `analyze-batch` (stems) and `null-test` (export vs. reference). Details in [`docs/audio-analysis.md`](docs/audio-analysis.md).
- **Technical mix report (`mix_report`)**: audits the Live set (routing, latency, formats) and the exported audio (clipping, phase, loudness presets such as streaming -14 / EBU R128 -23), stores the report as JSON + Markdown and diffs it against the previous one. It only reports facts and what to check; it never mixes for you. See [`docs/mix-report.md`](docs/mix-report.md).
- **Max for Live probe**: a measuring device (`FrequencIA Probe.amxd`, source in [`m4l/probe`](m4l/probe)) before and after each device of a track reports gain, clipping and true peak per plugin over OSC/UDP (`probe_chain`, requires Max for Live).
- **MCP server (stdio)** over the same tool registry, so Claude Code or any MCP client can drive Live. Destructive tools carry `destructiveHint` and ask for confirmation.
- **CLI agent** (`pnpm agent`) and **desktop app** (Electron + React 19) with chat, tool cards, sample library, Quick Loop, and per-role models. Providers: Ollama (local), Anthropic, OpenAI, Google, Groq.
- **Privacy by design**: API keys are encrypted with the OS (`safeStorage`) and never stored in plain text; fonts are bundled, nothing leaves the machine except the model request you choose.

## Architecture

```mermaid
flowchart LR
  subgraph TS["TypeScript monorepo"]
    UI["apps/desktop<br/>Electron + React"]
    CLI["packages/agent<br/>agent loop + CLI"]
    MCP["packages/mcp-server<br/>MCP stdio"]
    CORE["packages/core<br/>domain, music theory,<br/>46 tools"]
    BR["packages/ableton-bridge<br/>TCP client + zod protocol"]
    LLM["packages/llm<br/>5 providers"]
    LIB["packages/sample-library<br/>SQLite index"]
    AA["packages/audio-analysis<br/>Node adapter"]
    UI --> CLI
    CLI --> CORE
    MCP --> CORE
    CLI --> LLM
    CORE --> BR
    CORE --> LIB
    CORE --> AA
  end
  BR <-->|"JSON over TCP<br/>(schemas shared with Python)"| RS
  subgraph Live["Ableton Live"]
    RS["remote-script/FrequencIA<br/>Python 3.7+, stdlib only"]
    PROBE["m4l/probe<br/>Max for Live device"]
  end
  PROBE -.->|"OSC / UDP"| CORE
  AA -->|"subprocess + JSON"| PY["audio-analysis/<br/>Python CLI (uv)"]
```

Repository layout:

```
apps/desktop/          # Electron: main (services + IPC), preload, renderer (React)
packages/
  core/                # domain, music theory, tools, producer prompt (no infrastructure)
  ableton-bridge/      # TCP client + protocol (zod) + AbletonGateway + diagnostic CLI
  llm/                 # model catalog + createModel() for 5 providers
  agent/               # agent loop (AI SDK v7) + `pnpm agent` CLI
  sample-library/      # sample index (node:sqlite) + incremental indexer
  audio-analysis/      # Node adapter for the audio-analysis CLI (analyze_mix)
  mcp-server/          # MCP stdio server over the same tool registry
audio-analysis/        # Python CLI (uv): LUFS, true peak, clipping, spectrum, BPM, key
remote-script/
  FrequencIA/          # Remote Script (Python 3.7+, stdlib only)
  tests/               # pytest with Live Object Model fakes
  dev/fake_live.py     # the real Remote Script on fakes (`pnpm fake-live`)
m4l/probe/             # Max for Live probe device
protocol/
  schemas/             # JSON Schema: source of truth shared by TS and Python
  fixtures/            # valid/invalid cases validated by both sides
docs/
```

The protocol contract is a set of JSON Schemas plus shared fixtures: both the TypeScript client and the Python Remote Script are tested against the same cases, so neither side can drift. Live does not allow installing packages, so the Remote Script ships a minimal JSON Schema validator and runs on the stdlib only. See [`docs/protocol.md`](docs/protocol.md).

## Quick start

Requirements: Node 24+, pnpm 12+, [uv](https://docs.astral.sh/uv/), Git. Ableton Live is optional (see "Without Live").

```sh
pnpm install
(cd remote-script && uv sync)

pnpm fake-live                                  # Remote Script on fakes, 127.0.0.1:9877
pnpm agent --port 9877 "create a 4-bar beat"    # Ollama gpt-oss:20b by default
pnpm app                                        # desktop app in dev mode
```

With a real Live (11 or 12):

1. In Live: **Settings → Library → Location of User Library** (a fresh install has none and Live will not scan Remote Scripts), then restart Live.
2. `pnpm remote:install` copies the Remote Script and the Max for Live probe to your User Library.
3. In Live: **Preferences → Link, Tempo & MIDI → Control Surface → FrequencIA**, Input/Output = None.
4. `pnpm bridge:ping` should print the Live version. `pnpm live:check` verifies the Remote Script against real Live and undoes everything it did.

Full setup, installers (Windows `.exe`, macOS `.dmg`) and signing notes: [`docs/install.md`](docs/install.md).

### Analyze a mix without Live

```sh
cd audio-analysis && uv sync
uv run analyze mix.wav --target-lufs -14 --lufs-tolerance 0.5 --max-true-peak -1 --json
echo $?   # 0 = all checks pass, 1 = a check failed, 2 = bad input
```

### Use it from Claude Code (MCP)

```sh
claude mcp add frequencia -- node <repo>/node_modules/tsx/dist/cli.mjs <repo>/packages/mcp-server/src/bin.ts
```

The packaged app shows the exact command (using its own executable with `ELECTRON_RUN_AS_NODE=1`, so Node is not required) in **Settings → Use from Claude Code**.

## Commands

| Command                           | What it does                                                    |
| --------------------------------- | --------------------------------------------------------------- |
| `pnpm app`                        | Desktop app in development mode.                                |
| `pnpm app:e2e`                    | Full app walkthrough against real Live (Playwright).            |
| `pnpm agent [request]`            | Producer agent (one-shot or chat). `pnpm agent --help`.         |
| `pnpm mcp`                        | MCP server over stdio (development).                            |
| `pnpm remote:install`             | Installs the Remote Script in the User Library.                 |
| `pnpm bridge:ping`                | Connects to Live and prints version and capabilities.           |
| `pnpm bridge:call <cmd> '<json>'` | Runs one protocol command.                                      |
| `pnpm live:check`                 | Verifies the Remote Script against real Live and undoes it all. |
| `pnpm fake-live`                  | Real Remote Script on Live Object Model fakes, no Live needed.  |
| `pnpm test` / `pnpm py:test`      | TypeScript / Python tests. `pnpm test:interop`: TS ↔ Python.    |
| `pnpm py:audio-test`              | Audio-analysis CLI tests (synthetic fixtures).                  |

## Testing and quality

Everything below is reproducible from a clean checkout. Counts observed on the current `main`:

| Suite                                                               | Command              | Result                        |
| ------------------------------------------------------------------- | -------------------- | ----------------------------- |
| TypeScript (vitest: core, agent, bridge, llm, library, MCP, UI)     | `pnpm test`          | 1102 tests in 61 files passed |
| Remote Script (pytest, Live Object Model fakes, shared fixtures)    | `pnpm py:test`       | 593 passed                    |
| Audio analysis (pytest, seeded synthetic signals generated in-test) | `pnpm py:audio-test` | 68 passed                     |

Also in CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)): ESLint, Prettier, `tsc`, ruff, `vermin -t=3.7-` (guarantees the Remote Script syntax runs on Live 11's Python 3.7), and `pnpm test:interop` (TS client ↔ Python Remote Script over real TCP). Each audio-analysis test asserts the exit code and the JSON ("this bounce must land at -14 LUFS ±0.5"), using signals with known loudness so the numbers can be verified by hand.

## Design decisions

| Decision                                            | Why                                                                                                                                             |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Electron, not Tauri                                 | AI SDK, MCP SDK and the TCP client are Node: one runtime, no sidecars.                                                                          |
| Contract by shared fixtures                         | Both sides are tested against the same cases; neither can diverge.                                                                              |
| One command = one undo step                         | `begin/end_undo_step`, verified on Live 12.4.1.                                                                                                 |
| Main-thread loop on `Live.Base.Timer`               | `_Framework` ticks at ~3 Hz (~330 ms latency); a 20 ms `Live.Base.Timer` gave a 63 ms median latency (Live 12.4.1).                             |
| Only the extended notes API                         | Live 12 shows a modal if a script uses the old `set_notes`.                                                                                     |
| Tools never throw                                   | Invalid input returns a structured error so the model can fix it and retry (key for small local models).                                        |
| High-level musical tools, deterministic             | `write_drum_pattern`, `compose_song` and friends do the theory in code; the model never computes MIDI numbers.                                  |
| Parameters by the text Live displays                | The model says "800 Hz" or "-6 dB"; the script converts it with `str_for_value`, so native devices and plugins work alike with no scale tables. |
| Only three tools are destructive                    | `delete_track`, `delete_arrangement_clip` and `remove_probes` need approval (app) or confirmation (MCP); everything else is one Ctrl+Z.         |
| API keys in `safeStorage`; Electron `sandbox: true` | If the OS cannot encrypt, keys are not stored. The renderer has no Node access; everything goes through a typed, zod-validated IPC.             |
| `node:sqlite` for the sample index                  | Ships with Node 24 / Electron 44: no native module to rebuild, and the MCP server opens the same index read-only.                               |
| Recipes validated against a real Live dump          | A test fails if a sound-design or effect-chain recipe uses a parameter or option that does not exist in Live 12.4.1.                            |
| Same-seed reproducibility                           | `compose_song` and Quick Loop take a seed; the same seed gives the same result.                                                                 |

The full decision log (in Spanish) lives in earlier revisions of this README (`git log -p README.md`) and in [`SPEC.md`](SPEC.md).

## Documentation

All in Spanish, except where noted:

- [`docs/install.md`](docs/install.md): installers, dev environment, Remote Script in Live, release and signing.
- [`docs/protocol.md`](docs/protocol.md): the TCP protocol and every command.
- [`docs/audio-analysis.md`](docs/audio-analysis.md): metrics, CLI, exit codes, batch and null test.
- [`docs/mix-report.md`](docs/mix-report.md): findings, thresholds and the Max for Live probe.
- [`docs/models.md`](docs/models.md): per-role models and prompt caching.
- [`docs/manual-test-checklist.md`](docs/manual-test-checklist.md): manual checks against real Live.

## Status and limitations

- Developed and verified on Windows with Live 12.4.x; macOS installers are built in CI but I have not been able to test them on a Mac. The Remote Script targets Live 11 syntax (3.7) but Live 12-only APIs (e.g. `insert_device`, Drum Rack chains) are gated and fall back when missing.
- Live's API cannot render audio, so the agent cannot hear the set: `analyze_mix` and `mix_report` need you to **export the mix** (File → Export Audio/Video) and pass the path. Listening with a model is future work.
- The audio-analysis CLI needs `uv` on the `PATH` (and FFmpeg for mp3/m4a). BPM and key are estimates.
- The Max for Live probe needs Live Suite or the Max for Live add-on, and Live must be playing.
- `compose_song` drums are silent until a kit is loaded (the tool says so in a hint).
- Installers are unsigned (no developer certificate yet): expect SmartScreen / Gatekeeper warnings. Automatic updates are not implemented.
- Grouping tracks and effects on return tracks have no Live API support and are not offered.

## Prior art

[bschoepke/ableton-live-mcp](https://github.com/bschoepke/ableton-live-mcp), [glincker/ableton-skills](https://github.com/glincker/ableton-skills), [ideoforms/AbletonOSC](https://github.com/ideoforms/AbletonOSC) and [ahujasid/ableton-mcp](https://github.com/ahujasid/ableton-mcp) (all MIT) were studied to compare Live Object Model usage and borrow design ideas. No code was copied.

## License

[MIT](LICENSE) © 2026 Alan Shalem

# Full songs: compose_song, transitions, Arrangement automation, bus, recording

Make the agent produce complete tracks in the Arrangement and close the gaps listed in
`packages/core/src/prompts/producer.md` "Limits". Branch `feat/full-songs`. LOM-dependent
tasks (T3-T7) are only done after `pnpm live:check` passes against real Live.

## Specs

- **S1 — scope.** The user asked to implement everything in this list ("si hagamos que haga
  todo esto..."):
  > - Agrupar tracks.
  > - Grabar.
  > - Lanes de automatización de track en el Arrangement. Hoy la automatización vive dentro de cada clip.
  > - Automatización sobre clips de audio en el Arrangement (solo funciona en MIDI).
  >
  > Tampoco hay transiciones dedicadas (fills, risers, cortes antes del drop): las tiene que
  > componer el modelo como clips.
  >
  > se puede sumar una tool de alto nivel tipo compose_song. Le pasarías estilo, tempo y
  > estructura, y armaría secciones, variaciones y transiciones de un saque, sin depender de
  > que el modelo encadene 30 llamadas.
- **S2 — compose_song.** Decision: "Generador con semilla (Recomendado)": the model picks
  style, tempo, key and structure; code builds the sections, variations, fills and risers.
  Reproducible by seed, works with local models. Result lands in the Arrangement.
- **S3 — transitions.** Dedicated transitions: fills, risers and cuts before the drop
  (extends the existing `add_transition`: kick_out, snare_roll, crash).
- **S4 — track automation lanes in the Arrangement.** Automation over a span of the
  Arrangement (outside a single clip's own envelope), via the
  `duplicate_clip_to_arrangement` envelope stamp. Must not lose the clips under the span;
  must report when Live wrote nothing (Lock Envelopes).
- **S5 — automation on Arrangement audio clips.** Today refused with "automation on
  Arrangement audio clips is not possible through Live's API; automate a Session clip and
  copy it to the Arrangement" (`remote-script/FrequencIA/handlers/automation.py:128`).
  Support warped audio clips; unwarped stays a clear error.
- **S6 — grouping.** Decision: "Bus por ruteo (Recomendado)": create an audio track and
  route the chosen tracks' output to it. Real Live groups have no API (`group_track` is
  read-only); no keyboard/UI hacks (SPEC.md).
- **S7 — recording.** Decision: "Las dos": (a) resample tracks or master into a new audio
  track, (b) record automation in real time (reaches tempo and returns). Both run in real
  time.
- **S8 — order.** Decision: "Primero compose_song (Recomendado)": S2-S3 first (no Live
  needed), then S4-S7 verified against real Live.
- **S9 — docs.** Update `producer.md` (Arranging, Limits), README, docs and `live:check`
  for every new command/tool.

## Tasks

| ID  | Specs      | Route                                                                                                                          | Commit         |
| --- | ---------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------- |
| T1  | S2, S3     | inline — domain: seeded song generator (sections, variations, fills, risers, cuts) + tests                                     | 3ac37a1 (done) |
| T2  | S2, S3, S9 | worker — tool `compose_song` (creates tracks + sounds, writes the plan to the Arrangement), prompt, docs; desktop label inline | (this commit)  |
| T3  | S4, S9     | inline — protocol + Python + tool for Arrangement automation lanes; live:check                                                 |                |
| T4  | S5, S9     | inline — warped audio clip automation in the Arrangement; live:check                                                           |                |
| T5  | S6, S9     | inline — bus by output routing; live:check                                                                                     |                |
| T6  | S7a, S9    | inline — resample to audio track; live:check                                                                                   |                |
| T7  | S7b, S9    | inline — real-time automation recording; live:check                                                                            |                |

## Log

- **L1** (user, verbatim): "Lo que todavía no hace (lo declara el mismo prompt,
  producer.md:125-127): - Agrupar tracks. - Grabar. - Lanes de automatización de track en el
  Arrangement. Hoy la automatización vive dentro de cada clip. - Automatización sobre clips de
  audio en el Arrangement (solo funciona en MIDI). Tampoco hay transiciones dedicadas (fills,
  risers, cortes antes del drop): las tiene que componer el modelo como clips. Por eso el
  modelo que elijas pesa mucho. [...] Si después de probarlo sentís que se queda corto, se
  puede sumar una tool de alto nivel tipo compose_song. Le pasarías estilo, tempo y
  estructura, y armaría secciones, variaciones y transiciones de un saque, sin depender de
  que el modelo encadene 30 llamadas. Primero probalo tal como está, y si lo querés, lo
  diseñamos. si hagamos que haga todo esto..."
- **L2** (decisions): grouping = "Bus por ruteo (Recomendado)"; recording = "Las dos";
  compose_song = "Generador con semilla (Recomendado)"; order = "Primero compose_song
  (Recomendado)".
- **L3** (evidence): LOM has no track-lane or group API; Arrangement clips return None from
  `automation_envelope`; `duplicate_clip_to_arrangement` stamps session envelopes into the
  lane over the copy span, replaces clips under it, writes nothing for unwarped audio or with
  Lock Envelopes on (producer-pal `dev/live-api/arrangement-automation.md`, Live 12.4.6).
  Arrangement recording writes lanes when the API changes a parameter value.
- **L4**: Ableton Live is being reinstalled by the user; T3-T7 wait for real-Live checks.
  The explorer subagent was unavailable (provider 402 insufficient balance); exploration
  done inline.
- **L5** (T2 evidence): worker wrote the implementation before its tests (RED not observed);
  6 tool tests + full suite green (43 files, 845 tests), lint and typecheck exit 0. Drums
  track gets no kit (no reliable kit loader in the codebase): the tool returns a hint.

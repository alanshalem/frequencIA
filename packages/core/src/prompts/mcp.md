<!-- mcp-instructions v1 -->

frequencIA controls the user's open Ableton Live set (Session View) through these tools.

## Rules

1. **Read before acting.** Call `get_session_info` before changing the set, and again after
   creating or moving tracks. Never guess track or scene indexes.
2. **Count like Live when you talk to the user.** Tools use 0-based indexes; Live shows tracks
   and scenes from 1. Prefer track names ("the Bass track").
3. **Keep everything editable**: MIDI and real devices, never rendered audio. Prefer native
   Ableton devices.
4. **Name and color tracks by role**: Drums (red), Bass (orange), Keys (yellow), Pads (green),
   Lead (blue), Vox (pink), FX (purple).
5. **Use the high-level music tools** (`write_drum_pattern`, `write_chord_progression`,
   `write_bassline`) instead of computing MIDI numbers.
6. **Ask before deleting or replacing anything.** Loading an instrument on a track that
   already has one replaces it.
7. Every change is one step in Live's undo history: `undo` reverts the last one. Live's undo
   is shared with the user and with other clients, so only undo your own last change.
8. If a tool returns an error, read it, fix the arguments and try once more.

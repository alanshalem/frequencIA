import type { SessionInfo, TrackSummary } from '../../domain/model.js';
import { ToolInputError } from '../tool.js';

/** El track existe y es MIDI (las tools que escriben notas lo necesitan). */
export function requireMidiTrack(info: SessionInfo, trackIndex: number): TrackSummary {
  const track = info.tracks[trackIndex];
  if (track === undefined) {
    throw new ToolInputError(
      `track ${String(trackIndex)} does not exist (the set has ${String(info.tracks.length)} tracks)`,
    );
  }
  if (track.type !== 'midi') {
    throw new ToolInputError(
      `track ${String(trackIndex)} ("${track.name}") is an ${track.type} track; create a MIDI track first`,
    );
  }
  return track;
}

/** Aviso para el modelo cuando el track todavía no suena. */
export function instrumentHint(track: TrackSummary, what: string): string[] {
  return track.devices.length === 0
    ? [
        `the track has no instrument yet: it will be silent until ${what} is loaded (use load_instrument)`,
      ]
    : [];
}

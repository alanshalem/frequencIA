import type { SessionInfo, TrackSummary } from '../domain/model.js';

// Límite para no gastar contexto en sets enormes (los modelos locales tienen poco).
const MAX_TRACKS = 64;
const DEFAULT_SCENE_NAME = /^Scene \d+$|^$/;

interface TrackView {
  index: number;
  name: string;
  type: TrackSummary['type'];
  devices: string[];
  group_index?: number;
  muted?: true;
  soloed?: true;
  armed?: true;
}

/** Vista compacta del set para el LLM: omite valores por defecto para ahorrar tokens. */
export function sessionView(info: SessionInfo): Record<string, unknown> {
  const tracks: TrackView[] = info.tracks.slice(0, MAX_TRACKS).map((track) => ({
    index: track.index,
    name: track.name,
    type: track.type,
    devices: track.devices.map((device) => device.name),
    ...(track.groupIndex === null ? {} : { group_index: track.groupIndex }),
    ...(track.mute ? { muted: true as const } : {}),
    ...(track.solo ? { soloed: true as const } : {}),
    ...(track.arm === true ? { armed: true as const } : {}),
  }));
  const namedScenes = info.scenes
    .filter((scene) => !DEFAULT_SCENE_NAME.test(scene.name))
    .map((scene) => ({ index: scene.index, name: scene.name }));
  return {
    tempo: info.tempo,
    time_signature: `${String(info.timeSignature.numerator)}/${String(info.timeSignature.denominator)}`,
    is_playing: info.isPlaying,
    tracks,
    ...(info.tracks.length > MAX_TRACKS
      ? { tracks_truncated: `showing ${String(MAX_TRACKS)} of ${String(info.tracks.length)}` }
      : {}),
    return_tracks: info.returnTracks.map((track) => ({
      index: track.index,
      name: track.name,
      devices: track.devices.map((device) => device.name),
    })),
    scene_count: info.scenes.length,
    ...(namedScenes.length > 0 ? { named_scenes: namedScenes } : {}),
    selected_track: info.selectedTrack,
  };
}

import type {
  ArrangementClip,
  ArrangementState,
  ClipRef,
  Note,
  SessionInfo,
  TrackSummary,
} from '../../domain/model.js';
import { applyGroove, GROOVES, type GrooveName } from '../../domain/music/groove.js';
import { createRandom } from '../../domain/music/random.js';
import { ToolInputError, type ToolContext } from '../tool.js';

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

/**
 * Groove para partes melódicas (bajo, acordes, percusión euclidiana): el elegido, o recto, más
 * un resto chico de azar para que las repeticiones no sean idénticas.
 */
export function feel(
  notes: Note[],
  options: { groove: GrooveName | undefined; tempo: number; seed: number; drums?: boolean },
): Note[] {
  return applyGroove(notes, GROOVES[options.groove ?? 'straight'], {
    tempo: options.tempo,
    drums: options.drums ?? false,
    residual: { random: createRandom(options.seed), timingMs: 3, velocity: 4 },
  });
}

/** Aviso para el modelo cuando el track todavía no suena. */
export function instrumentHint(track: TrackSummary, what: string): string[] {
  return track.devices.length === 0
    ? [
        `the track has no instrument yet: it will be silent until ${what} is loaded (use load_instrument)`,
      ]
    : [];
}

/** El clip que nombra el input: arrangement_clip si vino, si no el slot scene_index. */
export function clipRef(input: {
  scene_index: number;
  arrangement_clip?: number | undefined;
}): ClipRef {
  return input.arrangement_clip === undefined
    ? input.scene_index
    : { arrangementIndex: input.arrangement_clip };
}

/** Compás (1 = inicio) de un tiempo en beats, redondeado para mostrarlo. */
export function barAt(beats: number, perBar: number): number {
  return Math.round((1 + beats / perBar) * 1000) / 1000;
}

/**
 * Crea un clip MIDI con sus notas (un paso de undo): en el Arrangement si vino start_bar, si no
 * en el slot scene_index. Devuelve dónde quedó, para la salida de la tool.
 */
export async function createNoteClip(
  ctx: ToolContext,
  input: { track_index: number; scene_index: number; start_bar?: number | undefined },
  perBar: number,
  clip: { length: number; name?: string; notes?: Note[] },
): Promise<{ where: Record<string, number>; notesAdded: number; length: number }> {
  const common = {
    trackIndex: input.track_index,
    length: clip.length,
    ...(clip.name === undefined ? {} : { name: clip.name }),
    ...(clip.notes === undefined ? {} : { notes: clip.notes }),
  };
  if (input.start_bar === undefined) {
    const created = await ctx.gateway.createMidiClip({ ...common, sceneIndex: input.scene_index });
    return {
      where: { scene_index: created.sceneIndex },
      notesAdded: created.notesAdded,
      length: created.length,
    };
  }
  const created = await ctx.gateway.createArrangementClip({
    ...common,
    time: (input.start_bar - 1) * perBar,
  });
  return {
    where: { start_bar: input.start_bar, arrangement_clip: created.arrangementIndex },
    notesAdded: created.notesAdded,
    length: created.endTime - created.startTime,
  };
}

/** Un clip del Arrangement de ese track que se superpone con [start, end), si hay. */
export function arrangementOverlap(
  arrangement: ArrangementState,
  trackIndex: number,
  start: number,
  end: number,
): ArrangementClip | undefined {
  const track = arrangement.tracks.find((candidate) => candidate.trackIndex === trackIndex);
  return track?.clips.find((clip) => clip.startTime < end - 1e-6 && clip.endTime > start + 1e-6);
}

export function overlapMessage(clip: ArrangementClip, trackIndex: number, perBar: number): string {
  return (
    `track ${String(trackIndex)} already has Arrangement clip ${String(clip.arrangementIndex)} ` +
    `"${clip.name}" at bars ${String(barAt(clip.startTime, perBar))}-` +
    `${String(barAt(clip.endTime, perBar))}; nothing was changed. Pick another bar or delete ` +
    'it first (delete_arrangement_clip, needs the user OK)'
  );
}

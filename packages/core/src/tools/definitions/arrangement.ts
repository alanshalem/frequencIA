import { z } from 'zod';

import { beatsPerBar } from '../../domain/model.js';
import { GatewayError } from '../../domain/ports.js';
import { arrangementClip, trackIndex } from '../inputs.js';
import { defineTool, ToolInputError } from '../tool.js';
import { arrangementOverlap, barAt, overlapMessage } from './shared.js';

/** Tope de copias por llamada: cada una es un paso de undo. */
const MAX_COPIES = 512;

export const getArrangement = defineTool({
  name: 'get_arrangement',
  description:
    'Read the Arrangement View: clips per track (arrangement_clip index, name, bars), song ' +
    'length, play position, loop, locators and which view is showing.',
  inputSchema: z.object({}),
  destructive: false,
  mutates: false,
  handler: async (ctx) => {
    const [info, arrangement] = await Promise.all([
      ctx.gateway.getSessionInfo(),
      ctx.gateway.getArrangement(),
    ]);
    const perBar = beatsPerBar(info.timeSignature);
    const bar = (beats: number): number => barAt(beats, perBar);
    return {
      view: arrangement.view,
      position_bar: bar(arrangement.currentTime),
      end_bar: bar(arrangement.songLength),
      loop: {
        on: arrangement.loop.enabled,
        from_bar: bar(arrangement.loop.start),
        bars: arrangement.loop.length / perBar,
      },
      ...(arrangement.cuePoints.length > 0
        ? { locators: arrangement.cuePoints.map((cue) => ({ name: cue.name, bar: bar(cue.time) })) }
        : {}),
      // Solo los tracks con clips: el resto ya está en get_session_info.
      tracks: arrangement.tracks
        .filter((track) => track.clips.length > 0)
        .map((track) => ({
          track_index: track.trackIndex,
          name: track.name,
          clips: track.clips.map((clip) => ({
            arrangement_clip: clip.arrangementIndex,
            name: clip.name,
            from_bar: bar(clip.startTime),
            to_bar: bar(clip.endTime),
            ...(clip.isMidi ? {} : { audio: true }),
            ...(clip.muted ? { muted: true } : {}),
          })),
        })),
    };
  },
});

export const arrangeScenes = defineTool({
  name: 'arrange_scenes',
  description:
    'Lay out a song in the Arrangement from Session scenes: sections play back to back from ' +
    'start_bar; each copies the clips of its scene on every track, repeated to fill the ' +
    'section. Never overwrites Arrangement clips. One undo step per copy.',
  inputSchema: z.object({
    sections: z
      .array(
        z.object({
          scene_index: z.int().min(0),
          bars: z.int().min(1).max(512).optional().describe('Default: its longest clip'),
        }),
      )
      .min(1)
      .max(64),
    start_bar: z.int().min(1).max(10000).default(1),
    track_indexes: z.array(trackIndex).min(1).max(256).optional().describe('Default: all'),
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    const [info, arrangement] = await Promise.all([
      ctx.gateway.getSessionInfo(),
      ctx.gateway.getArrangement(),
    ]);
    const perBar = beatsPerBar(info.timeSignature);
    const indexes = input.track_indexes ?? info.tracks.map((track) => track.index);
    const tracks = await Promise.all(indexes.map((index) => ctx.gateway.getTrack(index)));

    const copies: { trackIndex: number; sceneIndex: number; time: number }[] = [];
    const sections: Record<string, unknown>[] = [];
    let cursor = (input.start_bar - 1) * perBar;
    for (const section of input.sections) {
      const scene = info.scenes[section.scene_index];
      if (scene === undefined) {
        throw new ToolInputError(
          `scene ${String(section.scene_index)} does not exist (the set has ${String(info.scenes.length)})`,
        );
      }
      const clips = tracks.flatMap((track) =>
        track.clips
          .filter((clip) => clip.sceneIndex === section.scene_index)
          .map((clip) => ({ trackIndex: track.index, length: clip.length })),
      );
      if (clips.length === 0) {
        throw new ToolInputError(`scene ${String(section.scene_index)} has no clips to copy`);
      }
      const longest = Math.max(...clips.map((clip) => clip.length));
      const length =
        section.bars === undefined
          ? Math.ceil(longest / perBar - 1e-6) * perBar
          : section.bars * perBar;
      for (const clip of clips) {
        if (clip.length > length + 1e-6) {
          throw new ToolInputError(
            `the clip of track ${String(clip.trackIndex)} in scene ${String(section.scene_index)} ` +
              `is ${String(clip.length / perBar)} bars, longer than the section`,
          );
        }
        const repeats = Math.max(1, Math.floor(length / clip.length + 1e-6));
        for (let i = 0; i < repeats; i += 1) {
          copies.push({
            trackIndex: clip.trackIndex,
            sceneIndex: section.scene_index,
            time: cursor + i * clip.length,
          });
        }
      }
      sections.push({
        scene_index: section.scene_index,
        scene: scene.name,
        from_bar: barAt(cursor, perBar),
        to_bar: barAt(cursor + length, perBar),
        tracks: clips.length,
      });
      cursor += length;
    }
    if (copies.length > MAX_COPIES) {
      throw new ToolInputError(
        `that is ${String(copies.length)} clip copies (max ${String(MAX_COPIES)}); arrange fewer sections per call`,
      );
    }
    // Primero se valida todo: si algo pisaría un clip del Arrangement, no se copia nada.
    const lengths = new Map(
      tracks.flatMap((track) =>
        track.clips.map((clip) => [
          `${String(track.index)}:${String(clip.sceneIndex)}`,
          clip.length,
        ]),
      ),
    );
    for (const copy of copies) {
      const end =
        copy.time + (lengths.get(`${String(copy.trackIndex)}:${String(copy.sceneIndex)}`) ?? 0);
      const overlap = arrangementOverlap(arrangement, copy.trackIndex, copy.time, end);
      if (overlap !== undefined) {
        throw new ToolInputError(overlapMessage(overlap, copy.trackIndex, perBar));
      }
    }

    let done = 0;
    try {
      for (const copy of copies) {
        await ctx.gateway.duplicateClipToArrangement(copy.trackIndex, copy.sceneIndex, copy.time);
        done += 1;
      }
    } catch (error) {
      if (!(error instanceof GatewayError)) throw error;
      throw new GatewayError(
        error.code,
        `${error.message} (stopped after ${String(done)} copies = ${String(done)} undo steps)`,
      );
    }
    return {
      sections,
      to_bar: barAt(cursor, perBar),
      copies: done,
      undo_steps: done,
      hint: 'tracks playing Session clips ignore the Arrangement: transport play_arrangement plays it',
    };
  },
});

export const deleteArrangementClip = defineTool({
  name: 'delete_arrangement_clip',
  description:
    'Delete a clip from the Arrangement (arrangement_clip from get_arrangement). To move a ' +
    'clip: copy it with duplicate_clip_to_arrangement, then delete the original.',
  inputSchema: z.object({
    track_index: trackIndex,
    arrangement_clip: arrangementClip.unwrap(),
  }),
  destructive: true,
  mutates: true,
  handler: async (ctx, input) => {
    const [info, deleted] = await Promise.all([
      ctx.gateway.getSessionInfo(),
      ctx.gateway.deleteArrangementClip(input.track_index, input.arrangement_clip),
    ]);
    const perBar = beatsPerBar(info.timeSignature);
    return {
      deleted: deleted.deleted,
      from_bar: barAt(deleted.startTime, perBar),
      to_bar: barAt(deleted.endTime, perBar),
    };
  },
});

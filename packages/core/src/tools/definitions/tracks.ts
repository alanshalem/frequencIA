import { z } from 'zod';

import { trackIndex } from '../inputs.js';
import { defineTool } from '../tool.js';
import { compactMixer } from './mixer.js';

export const createTrack = defineTool({
  name: 'create_track',
  description:
    'Create an empty track. midi: for instruments (it has no instrument yet); audio: for ' +
    'audio files; return: for shared reverb or delay (every track gets a send to it; effects ' +
    'on returns are not supported yet). Name tracks by role: Drums, Bass, Keys, Pads, Lead, FX.',
  inputSchema: z.object({
    type: z.enum(['midi', 'audio', 'return']).default('midi'),
    name: z.string().min(1).max(200).optional(),
    index: z.int().min(-1).optional().describe('Position (not for returns); omit for the end'),
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    const options = {
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.index === undefined ? {} : { index: input.index }),
    };
    if (input.type === 'return') {
      const created = await ctx.gateway.createReturnTrack(options);
      return { return_index: created.returnIndex, name: created.name };
    }
    const created =
      input.type === 'audio'
        ? await ctx.gateway.createAudioTrack(options)
        : await ctx.gateway.createMidiTrack(options);
    return { track_index: created.trackIndex, name: created.name };
  },
});

export const renameTrack = defineTool({
  name: 'rename_track',
  description: 'Rename a track (use role names: Drums, Bass, Keys, Pads, Lead, Vox, FX).',
  inputSchema: z.object({ track_index: trackIndex, name: z.string().min(1).max(200) }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => ({
    track_index: input.track_index,
    name: await ctx.gateway.renameTrack(input.track_index, input.name),
  }),
});

/** Colores por nombre, cercanos a la paleta de Live (Live ajusta al más parecido). */
export const TRACK_COLORS = {
  red: '#FF3636',
  orange: '#FF8F1F',
  yellow: '#FFF034',
  lime: '#B8FF44',
  green: '#3DC300',
  cyan: '#1FE6E6',
  blue: '#10A4EE',
  purple: '#8B66F0',
  pink: '#FF64C4',
  gray: '#9A9A9A',
} as const;

const colorNames = Object.keys(TRACK_COLORS) as (keyof typeof TRACK_COLORS)[];

export const setTrackColor = defineTool({
  name: 'set_track_color',
  description: `Color a track. Use a name (${colorNames.join(', ')}) or "#RRGGBB".`,
  inputSchema: z.object({
    track_index: trackIndex,
    color: z.union([z.enum(colorNames), z.string().regex(/^#[0-9A-Fa-f]{6}$/)]),
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    const hex =
      input.color in TRACK_COLORS
        ? TRACK_COLORS[input.color as keyof typeof TRACK_COLORS]
        : input.color;
    return {
      track_index: input.track_index,
      color: await ctx.gateway.setTrackColor(input.track_index, hex),
    };
  },
});

export const deleteTrack = defineTool({
  name: 'delete_track',
  description: 'Delete a track with all its clips and devices (Ctrl+Z brings it back).',
  inputSchema: z.object({ track_index: trackIndex }),
  destructive: true,
  mutates: true,
  handler: async (ctx, input) => {
    const result = await ctx.gateway.deleteTrack(input.track_index);
    return { deleted: result.deleted, tracks_left: result.trackCount };
  },
});

export const getTrack = defineTool({
  name: 'get_track',
  description:
    'Details of one track: mixer (volume, pan, sends as Live shows them), devices (on/off), ' +
    'Session clips by scene and Arrangement clips.',
  inputSchema: z.object({ track_index: trackIndex }),
  destructive: false,
  mutates: false,
  handler: async (ctx, input) => {
    const track = await ctx.gateway.getTrack(input.track_index);
    return {
      index: track.index,
      name: track.name,
      type: track.type,
      mixer: compactMixer(track.mixer),
      devices: track.devices.map((device) => ({
        index: device.index,
        name: device.name,
        ...(device.isOn === false ? { off: true } : {}),
      })),
      clips: track.clips.map((clip) => ({
        scene_index: clip.sceneIndex,
        name: clip.name,
        length_beats: clip.length,
        ...(clip.isPlaying ? { playing: true } : {}),
      })),
      ...(track.arrangementClips.length > 0
        ? {
            arrangement_clips: track.arrangementClips.map((clip) => ({
              name: clip.name,
              start_beat: clip.startTime,
              end_beat: clip.endTime,
            })),
          }
        : {}),
    };
  },
});

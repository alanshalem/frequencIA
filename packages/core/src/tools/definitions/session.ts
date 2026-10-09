import { z } from 'zod';

import { sessionView } from '../session-view.js';
import { defineTool, ToolInputError } from '../tool.js';

export const getSessionInfo = defineTool({
  name: 'get_session_info',
  description:
    'Read the current Live set: tempo, time signature, tracks (index, name, type, devices), ' +
    'return tracks, scenes and the selected track. Use it to find track indexes; never guess them.',
  inputSchema: z.object({}),
  destructive: false,
  mutates: false,
  handler: async (ctx) => sessionView(await ctx.gateway.getSessionInfo()),
});

export const setTempo = defineTool({
  name: 'set_tempo',
  description: 'Set the song tempo in BPM.',
  inputSchema: z.object({ bpm: z.number().min(20).max(999) }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => ({ tempo: await ctx.gateway.setTempo(input.bpm) }),
});

export const undo = defineTool({
  name: 'undo',
  description:
    'Undo the last change in Live (like Ctrl+Z). Every tool call that changes the set is ' +
    'exactly one undo step.',
  inputSchema: z.object({}),
  destructive: false,
  mutates: true,
  handler: async (ctx) => ({ undone: await ctx.gateway.undo() }),
});

export const setTimeSignature = defineTool({
  name: 'set_time_signature',
  description: 'Set the song time signature, e.g. 4/4, 3/4, 6/8, 7/8.',
  inputSchema: z.object({
    numerator: z.int().min(1).max(99),
    denominator: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(8), z.literal(16)]),
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    const signature = await ctx.gateway.setTimeSignature(input);
    return { time_signature: `${String(signature.numerator)}/${String(signature.denominator)}` };
  },
});

export const createScene = defineTool({
  name: 'create_scene',
  description:
    'Add a scene (a row of clip slots) to Session View, e.g. to hold a new section ' +
    '("Intro", "Drop"). Omit index to add it at the end.',
  inputSchema: z.object({
    name: z.string().min(1).max(200).optional(),
    index: z.int().min(-1).optional().describe('Position; omit or -1 to add it at the end'),
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    const created = await ctx.gateway.createScene(input);
    return { scene_index: created.sceneIndex, name: created.name };
  },
});

export const transport = defineTool({
  name: 'transport',
  description:
    'Play or stop Live, launch a clip (track_index + scene_index) or a whole scene ' +
    '(scene_index), or stop the clips of a track (track_index). Not undo steps; do not start ' +
    'playback unless the user asks to hear something.',
  inputSchema: z.object({
    action: z.enum(['play', 'stop', 'fire_clip', 'fire_scene', 'stop_track']),
    track_index: z.int().min(0).optional(),
    scene_index: z.int().min(0).optional(),
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    const need = (value: number | undefined, field: string): number => {
      if (value === undefined) throw new ToolInputError(`${input.action} needs ${field}`);
      return value;
    };
    switch (input.action) {
      case 'play':
      case 'stop':
        return { playing: await ctx.gateway.setPlayback(input.action === 'play') };
      case 'fire_clip': {
        const track = need(input.track_index, 'track_index');
        const scene = need(input.scene_index, 'scene_index');
        await ctx.gateway.fireClip(track, scene);
        return { fired_clip: { track_index: track, scene_index: scene } };
      }
      case 'fire_scene': {
        const scene = need(input.scene_index, 'scene_index');
        await ctx.gateway.fireScene(scene);
        return { fired_scene: scene };
      }
      case 'stop_track': {
        const track = need(input.track_index, 'track_index');
        await ctx.gateway.stopClip(track);
        return { stopped_track: track };
      }
    }
  },
});

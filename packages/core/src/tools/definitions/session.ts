import { z } from 'zod';

import { beatsPerBar } from '../../domain/model.js';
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
    'Play/stop, fire_clip (track_index + scene_index), fire_scene, stop_track. Arrangement: ' +
    'show_arrangement / show_session, go_to_bar (bar), loop_bars (bar + bars), loop_off, ' +
    'play_arrangement (from bar). Not undo steps; play only if the user asks to hear something.',
  inputSchema: z.object({
    action: z.enum([
      'play',
      'stop',
      'fire_clip',
      'fire_scene',
      'stop_track',
      'show_arrangement',
      'show_session',
      'go_to_bar',
      'loop_bars',
      'loop_off',
      'play_arrangement',
    ]),
    track_index: z.int().min(0).optional(),
    scene_index: z.int().min(0).optional(),
    bar: z.number().min(1).max(10000).optional(),
    bars: z.number().gt(0).max(10000).optional(),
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
      case 'show_arrangement':
      case 'show_session': {
        const view = input.action === 'show_arrangement' ? 'arrangement' : 'session';
        return { view: (await ctx.gateway.setArrangement({ view })).view };
      }
      case 'loop_off': {
        const { loop } = await ctx.gateway.setArrangement({ loopEnabled: false });
        return { loop: loop.enabled };
      }
      case 'go_to_bar':
      case 'loop_bars':
      case 'play_arrangement': {
        const { timeSignature } = await ctx.gateway.getSessionInfo();
        const perBar = beatsPerBar(timeSignature);
        if (input.action === 'loop_bars') {
          const start = (need(input.bar, 'bar') - 1) * perBar;
          const { loop } = await ctx.gateway.setArrangement({
            loopStart: start,
            loopLength: need(input.bars, 'bars') * perBar,
            loopEnabled: true,
          });
          return { loop: { from_bar: 1 + loop.start / perBar, bars: loop.length / perBar } };
        }
        const bar = input.action === 'go_to_bar' ? need(input.bar, 'bar') : (input.bar ?? 1);
        if (input.action === 'go_to_bar') {
          const moved = await ctx.gateway.setArrangement({ time: (bar - 1) * perBar });
          return { position_bar: 1 + moved.currentTime / perBar };
        }
        // Play arranca desde el marcador de inicio: se arranca y después se salta al compás.
        const playing = await ctx.gateway.setPlayback(true);
        const moved = await ctx.gateway.setArrangement({
          time: (bar - 1) * perBar,
          backToArrangement: true,
          view: 'arrangement',
        });
        return { playing, from_bar: 1 + moved.currentTime / perBar };
      }
    }
  },
});

import { z } from 'zod';

import { sessionView } from '../session-view.js';
import { defineTool } from '../tool.js';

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

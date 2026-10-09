import { z } from 'zod';

import { defineTool } from '../tool.js';

export const createMidiTrack = defineTool({
  name: 'create_midi_track',
  description:
    'Create an empty MIDI track (no instrument yet). Name it by role: Drums, Bass, Keys, ' +
    'Pads, Lead, FX.',
  inputSchema: z.object({
    name: z.string().min(1).max(200).optional(),
    index: z.int().min(-1).optional().describe('Position; omit or -1 to add it at the end'),
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    const created = await ctx.gateway.createMidiTrack(input);
    return { track_index: created.trackIndex, name: created.name };
  },
});

import { z } from 'zod';

import { trackIndex } from '../inputs.js';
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

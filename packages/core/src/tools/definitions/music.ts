import { z } from 'zod';

import { beatsPerBar } from '../../domain/model.js';
import {
  DRUM_STYLE_NAMES,
  DRUM_STYLES,
  generateDrumPattern,
  type DrumStyleName,
} from '../../domain/music/drum-patterns.js';
import { sceneIndex, trackIndex } from '../inputs.js';
import { defineTool, ToolInputError } from '../tool.js';

const styleList = DRUM_STYLE_NAMES.map((name) => {
  const [min, max] = DRUM_STYLES[name].bpm;
  return `${name} (${String(min)}-${String(max)} BPM)`;
}).join(', ');

export const writeDrumPattern = defineTool({
  name: 'write_drum_pattern',
  description:
    'Write a complete drum groove as a new MIDI clip on a MIDI track (General MIDI / Drum ' +
    `Rack mapping: C1 kick, D1 snare, D#1 clap, F#1 closed hat). Styles: ${styleList}. ` +
    'Creates the clip in an empty slot; clip and notes are a single undo step.',
  inputSchema: z.object({
    track_index: trackIndex,
    scene_index: sceneIndex,
    style: z.enum(DRUM_STYLE_NAMES as [DrumStyleName, ...DrumStyleName[]]),
    bars: z.int().min(1).max(64).default(4),
    swing: z
      .number()
      .min(0)
      .max(1)
      .optional()
      .describe('0 = straight, 1 = triplet feel. Default: per style'),
    humanize: z
      .number()
      .min(0)
      .max(1)
      .optional()
      .describe('Timing/velocity variation. Default: per style'),
    fills: z.boolean().default(true).describe('Snare fill on the last bar'),
    seed: z.int().min(0).optional().describe('Reuse a previous seed to get the same groove'),
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    const info = await ctx.gateway.getSessionInfo();
    const track = info.tracks[input.track_index];
    if (track === undefined) {
      throw new ToolInputError(
        `track ${String(input.track_index)} does not exist (the set has ${String(info.tracks.length)} tracks)`,
      );
    }
    if (track.type !== 'midi') {
      throw new ToolInputError(
        `track ${String(input.track_index)} ("${track.name}") is an ${track.type} track; ` +
          'create a MIDI track first',
      );
    }
    const style = DRUM_STYLES[input.style];
    const perBar = beatsPerBar(info.timeSignature);
    const seed = input.seed ?? ctx.newSeed();
    const notes = generateDrumPattern({
      style: input.style,
      bars: input.bars,
      beatsPerBar: perBar,
      fills: input.fills,
      seed,
      ...(input.swing === undefined ? {} : { swing: input.swing }),
      ...(input.humanize === undefined ? {} : { humanize: input.humanize }),
    });
    const created = await ctx.gateway.createMidiClip({
      trackIndex: input.track_index,
      sceneIndex: input.scene_index,
      length: input.bars * perBar,
      name: `${input.style} beat`,
      notes,
    });

    const [minBpm, maxBpm] = style.bpm;
    const hints: string[] = [];
    if (info.tempo < minBpm || info.tempo > maxBpm) {
      hints.push(
        `${input.style} usually sits at ${String(minBpm)}-${String(maxBpm)} BPM; the set is at ` +
          `${String(info.tempo)} BPM (use set_tempo if the user wants the typical feel)`,
      );
    }
    if (track.devices.length === 0) {
      hints.push(
        'the track has no instrument yet: it will be silent until a Drum Rack kit is loaded',
      );
    }
    return {
      track_index: created.trackIndex,
      scene_index: created.sceneIndex,
      style: input.style,
      bars: input.bars,
      notes_added: created.notesAdded,
      seed,
      ...(hints.length > 0 ? { hints } : {}),
    };
  },
});

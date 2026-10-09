import { z } from 'zod';

import { beatsPerBar, type Note } from '../../domain/model.js';
import { GatewayError } from '../../domain/ports.js';
import { midiToNoteName } from '../../domain/music/notes.js';
import { createRandom } from '../../domain/music/random.js';
import { humanize, sortNotes } from '../../domain/music/rhythm.js';
import {
  euclidean,
  QUANTIZE_GRID_NAMES,
  QUANTIZE_GRIDS,
  quantizeNotes,
  transposeNotes,
  type QuantizeGrid,
} from '../../domain/music/transform.js';
import { pitch, sceneIndex, trackIndex } from '../inputs.js';
import { defineTool, ToolInputError } from '../tool.js';
import { instrumentHint, requireMidiTrack } from './shared.js';

const grid = z.enum(QUANTIZE_GRID_NAMES as [QuantizeGrid, ...QuantizeGrid[]]);

export const transformClip = defineTool({
  name: 'transform_clip',
  description:
    'Change the notes of a MIDI clip, in this order: transpose (semitones, 12 = one octave ' +
    'up), quantize (to a grid, T = triplets; strength 100 = exact) and humanize (random ' +
    'timing and velocity, reproducible with seed). Pass at least one. One undo step.',
  inputSchema: z.object({
    track_index: trackIndex,
    scene_index: sceneIndex,
    transpose: z.int().min(-48).max(48).optional(),
    quantize: grid.optional(),
    strength: z.int().min(1).max(100).default(100).describe('Quantize strength, percent'),
    humanize_ms: z.number().min(0).max(40).optional().describe('Max timing shift in ms'),
    humanize_velocity: z.int().min(0).max(40).optional().describe('Max velocity change'),
    seed: z.int().min(0).optional(),
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    const humanizing = input.humanize_ms !== undefined || input.humanize_velocity !== undefined;
    if (input.transpose === undefined && input.quantize === undefined && !humanizing) {
      throw new ToolInputError('pass transpose, quantize or humanize_ms / humanize_velocity');
    }
    const [{ tempo }, clip] = await Promise.all([
      ctx.gateway.getSessionInfo(),
      ctx.gateway.getClipNotes(input.track_index, input.scene_index),
    ]);
    if (clip.notes.length === 0) throw new ToolInputError('the clip has no notes');
    const seed = humanizing ? (input.seed ?? ctx.newSeed()) : undefined;
    let notes: Note[] = clip.notes;
    try {
      if (input.transpose !== undefined) notes = transposeNotes(notes, input.transpose);
      if (input.quantize !== undefined) {
        notes = quantizeNotes(notes, input.quantize, input.strength / 100);
      }
      if (seed !== undefined) {
        const timing = ((input.humanize_ms ?? 0) / 1000) * (tempo / 60);
        const velocity = input.humanize_velocity ?? 0;
        notes = sortNotes(humanize(notes, { timing, velocity }, createRandom(seed)));
      }
    } catch (error) {
      throw new ToolInputError((error as Error).message);
    }
    await ctx.gateway.replaceNotes(input.track_index, input.scene_index, notes);
    return {
      notes: notes.length,
      ...(input.transpose === undefined ? {} : { transposed: input.transpose }),
      ...(input.quantize === undefined
        ? {}
        : { quantized: `${input.quantize} at ${String(input.strength)}%` }),
      ...(seed === undefined ? {} : { humanize_seed: seed }),
    };
  },
});

export const writeEuclideanRhythm = defineTool({
  name: 'write_euclidean_rhythm',
  description:
    'Write a Euclidean rhythm: `pulses` hits spread as evenly as possible over `steps` ' +
    '(E(3,8) = tresillo, E(5,8) = cinquillo, E(4,16) = four on the floor), repeated to fill ' +
    'the clip. Adds the notes to the clip if the slot already has one (to layer percussion), ' +
    'otherwise creates a clip. One undo step.',
  inputSchema: z.object({
    track_index: trackIndex,
    scene_index: sceneIndex,
    pitch,
    pulses: z.int().min(1).max(64),
    steps: z.int().min(1).max(64).default(16),
    rotation: z.int().min(-64).max(64).default(0).describe('Shift the pattern left by steps'),
    step_length: grid.default('1/16').describe('Length of each step'),
    bars: z.int().min(1).max(64).default(1).describe('Clip length when a new clip is created'),
    velocity: z.int().min(1).max(127).default(100),
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    if (input.pulses > input.steps) {
      throw new ToolInputError(`pulses (${String(input.pulses)}) cannot exceed steps`);
    }
    const info = await ctx.gateway.getSessionInfo();
    const track = requireMidiTrack(info, input.track_index);
    const existing = await ctx.gateway
      .getClip(input.track_index, input.scene_index)
      .catch((error: unknown) => {
        if (error instanceof GatewayError && error.code === 'NOT_FOUND') return null;
        throw error;
      });
    const length = existing?.length ?? input.bars * beatsPerBar(info.timeSignature);
    const step = QUANTIZE_GRIDS[input.step_length];
    const pattern = euclidean(input.pulses, input.steps, input.rotation);
    const notes: Note[] = [];
    for (let i = 0; i * step < length - 1e-9; i += 1) {
      if (pattern[i % pattern.length] === true) {
        notes.push({
          pitch: input.pitch,
          startTime: i * step,
          duration: step * 0.9,
          velocity: input.velocity,
          mute: false,
        });
      }
    }
    if (existing === null) {
      await ctx.gateway.createMidiClip({
        trackIndex: input.track_index,
        sceneIndex: input.scene_index,
        length,
        name: `E(${String(input.pulses)},${String(input.steps)}) ${midiToNoteName(input.pitch)}`,
        notes,
      });
    } else {
      await ctx.gateway.addNotes(input.track_index, input.scene_index, notes);
    }
    const hints = instrumentHint(track, 'an instrument or drum kit');
    return {
      pattern: pattern.map((hit) => (hit ? 'x' : '.')).join(''),
      notes_added: notes.length,
      clip: existing === null ? 'created' : 'added to the existing clip',
      ...(hints.length > 0 ? { hints } : {}),
    };
  },
});

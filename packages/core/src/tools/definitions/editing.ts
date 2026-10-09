import { z } from 'zod';

import { beatsPerBar, type Note } from '../../domain/model.js';
import { GatewayError, type AbletonGateway } from '../../domain/ports.js';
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

/** Lee, transforma y reescribe las notas de un clip en un solo paso de undo. */
async function rewriteNotes(
  gateway: AbletonGateway,
  trackIndexValue: number,
  sceneIndexValue: number,
  transform: (notes: Note[]) => Note[],
): Promise<{ notes: number }> {
  const clip = await gateway.getClipNotes(trackIndexValue, sceneIndexValue);
  if (clip.notes.length === 0) throw new ToolInputError('the clip has no notes');
  let changed: Note[];
  try {
    changed = transform(clip.notes);
  } catch (error) {
    throw new ToolInputError((error as Error).message);
  }
  await gateway.replaceNotes(trackIndexValue, sceneIndexValue, changed);
  return { notes: changed.length };
}

export const transposeClip = defineTool({
  name: 'transpose_clip',
  description:
    'Transpose every note of a MIDI clip by semitones (12 = one octave up). One undo step.',
  inputSchema: z.object({
    track_index: trackIndex,
    scene_index: sceneIndex,
    semitones: z.int().min(-48).max(48),
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => ({
    ...(await rewriteNotes(ctx.gateway, input.track_index, input.scene_index, (notes) =>
      transposeNotes(notes, input.semitones),
    )),
    semitones: input.semitones,
  }),
});

export const quantizeClip = defineTool({
  name: 'quantize_clip',
  description:
    'Quantize the note starts of a MIDI clip to a grid (T = triplets). strength 100 = exact, ' +
    'lower keeps part of the human feel. One undo step.',
  inputSchema: z.object({
    track_index: trackIndex,
    scene_index: sceneIndex,
    grid: grid.default('1/16'),
    strength: z.int().min(1).max(100).default(100).describe('Percent'),
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => ({
    ...(await rewriteNotes(ctx.gateway, input.track_index, input.scene_index, (notes) =>
      quantizeNotes(notes, input.grid, input.strength / 100),
    )),
    grid: input.grid,
    strength: input.strength,
  }),
});

export const humanizeClip = defineTool({
  name: 'humanize_clip',
  description:
    'Add small random timing and velocity variations to a MIDI clip so it sounds less ' +
    'mechanical. Reproducible with seed. One undo step.',
  inputSchema: z.object({
    track_index: trackIndex,
    scene_index: sceneIndex,
    timing_ms: z.number().min(0).max(40).default(10).describe('Max timing shift in ms'),
    velocity: z.int().min(0).max(40).default(8).describe('Max velocity change'),
    seed: z.int().min(0).optional(),
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    const { tempo } = await ctx.gateway.getSessionInfo();
    const seed = input.seed ?? ctx.newSeed();
    const timing = (input.timing_ms / 1000) * (tempo / 60);
    const result = await rewriteNotes(ctx.gateway, input.track_index, input.scene_index, (notes) =>
      sortNotes(humanize(notes, { timing, velocity: input.velocity }, createRandom(seed))),
    );
    return { ...result, seed };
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

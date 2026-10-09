import { z } from 'zod';

import {
  DRUM_ONE_SHOTS,
  SAMPLE_CATEGORIES,
  type DrumOneShot,
  type Sample,
  type SampleCategory,
} from '../../domain/samples/samples.js';
import { createRandom } from '../../domain/music/random.js';
import { assignDrumPads } from '../../domain/samples/drum-kit.js';
import { midiToNoteName } from '../../domain/music/notes.js';
import { pitch, trackIndex } from '../inputs.js';
import { defineTool, ToolInputError, type ToolContext } from '../tool.js';

const MAX_RESULTS = 25;
/** Entre cuántos one-shots de cada voz se sortea al armar un kit por voces. */
const VOICE_CANDIDATES = 500;
/** Margen para buscar por BPM ("loops a 124") sin exigir el número exacto. */
const BPM_MARGIN = 0.05;

function library(ctx: ToolContext): NonNullable<ToolContext['samples']> {
  if (ctx.samples === undefined) {
    throw new ToolInputError(
      'the sample library is not available: the user can add folders in the Library screen',
    );
  }
  return ctx.samples;
}

/** Ruta de un sample: por id de search_samples o una ruta absoluta (exactamente uno). */
export async function samplePath(
  ctx: ToolContext,
  input: { sample_id?: number | undefined; file_path?: string | undefined },
): Promise<string> {
  if ((input.sample_id === undefined) === (input.file_path === undefined)) {
    throw new ToolInputError('pass exactly one of sample_id or file_path');
  }
  if (input.file_path !== undefined) return input.file_path;
  const sample = await library(ctx).get(input.sample_id ?? 0);
  if (sample === null) {
    throw new ToolInputError(`no sample with id ${String(input.sample_id)}; use search_samples`);
  }
  return sample.path;
}

function describe(sample: Sample): Record<string, unknown> {
  return {
    id: sample.id,
    name: sample.name,
    kind: sample.kind,
    ...(sample.category === null ? {} : { category: sample.category }),
    ...(sample.drum === null ? {} : { drum: sample.drum }),
    ...(sample.bpm === null ? {} : { bpm: sample.bpm }),
    ...(sample.key === null ? {} : { key: sample.key }),
    ...(sample.durationSec === null ? {} : { seconds: Math.round(sample.durationSec * 10) / 10 }),
    folder: sample.tags.join('/'),
  };
}

export const searchSamples = defineTool({
  name: 'search_samples',
  description:
    "Search the user's sample library (their own folders, indexed by the app). Loops carry " +
    'BPM and key when the file name says so; drum one-shots are tagged kick, snare, clap, ' +
    'hihat or percussion. Use the id with create_audio_clip (loops on audio tracks) or ' +
    'load_sample (one-shots into Simpler on MIDI tracks).',
  inputSchema: z.object({
    text: z
      .string()
      .max(100)
      .optional()
      .describe('Words in the name or folders, e.g. "deep house"'),
    kind: z.enum(['loop', 'one-shot']).optional(),
    category: z
      .enum(SAMPLE_CATEGORIES as unknown as [SampleCategory, ...SampleCategory[]])
      .optional(),
    drum: z.enum(DRUM_ONE_SHOTS as unknown as [DrumOneShot, ...DrumOneShot[]]).optional(),
    bpm: z.number().min(40).max(300).optional().describe('Around this tempo (±5%)'),
    key: z.string().max(4).optional().describe('e.g. "Am", "F#m", "C"'),
    limit: z.int().min(1).max(MAX_RESULTS).default(10),
  }),
  destructive: false,
  mutates: false,
  handler: async (ctx, input) => {
    const repository = library(ctx);
    if ((await repository.count()) === 0) {
      throw new ToolInputError(
        'the sample library is empty: the user can add folders in the Library screen',
      );
    }
    const results = await repository.search({
      ...(input.text === undefined ? {} : { text: input.text }),
      ...(input.kind === undefined ? {} : { kind: input.kind }),
      ...(input.category === undefined ? {} : { category: input.category }),
      ...(input.drum === undefined ? {} : { drum: input.drum }),
      ...(input.key === undefined ? {} : { key: input.key }),
      ...(input.bpm === undefined
        ? {}
        : { bpmMin: input.bpm * (1 - BPM_MARGIN), bpmMax: input.bpm * (1 + BPM_MARGIN) }),
      limit: input.limit,
    });
    return { count: results.length, samples: results.map(describe) };
  },
});

export const loadSample = defineTool({
  name: 'load_sample',
  description:
    'Load a sample into Simpler on a MIDI track (inserts Simpler if the track has none; it ' +
    'replaces the sample of an existing one). Simpler plays the sample unpitched at C3 (60). ' +
    'one_shot defaults to true for one-shots. Live records it as 2 undo steps.',
  inputSchema: z.object({
    track_index: trackIndex,
    sample_id: z.int().min(1).optional(),
    file_path: z.string().min(1).max(1000).optional(),
    one_shot: z.boolean().optional(),
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    const path = await samplePath(ctx, input);
    const sample = input.sample_id === undefined ? null : await library(ctx).get(input.sample_id);
    const oneShot = input.one_shot ?? (sample === null ? undefined : sample.kind === 'one-shot');
    const loaded = await ctx.gateway.loadSample(
      input.track_index,
      path,
      oneShot === undefined ? {} : { oneShot },
    );
    return {
      track_index: input.track_index,
      device_index: loaded.deviceIndex,
      sample: loaded.sample,
      play_with: 'C3 (60)',
      undo_steps: loaded.undoSteps,
    };
  },
});

export const buildDrumRack = defineTool({
  name: 'build_drum_rack',
  description:
    "Build a Drum Rack from the user's samples on a MIDI track: one pad (Simpler, one-shot) " +
    'per sample, on the General MIDI notes write_drum_pattern plays (kick C1, snare D1, clap ' +
    'D#1, closed hat F#1, open hat A#1; hats choke each other). Either let it pick samples by ' +
    'voice (voices: ["kick","snare","hihat"], reproducible with seed; no search needed) or ' +
    'pass sample ids from search_samples (pad optional). Then write_drum_pattern on that track ' +
    'plays the kit. Without track_index it creates the MIDI track (track_name, default ' +
    '"Drums"). Needs Live 12.3. Live records it as 2 undo steps (plus 1 for a new track).',
  inputSchema: z.object({
    track_index: trackIndex.optional(),
    track_name: z.string().min(1).max(200).default('Drums'),
    voices: z
      .array(z.enum(DRUM_ONE_SHOTS as unknown as [DrumOneShot, ...DrumOneShot[]]))
      .min(1)
      .max(8)
      .optional(),
    seed: z.int().min(0).optional(),
    pads: z
      .array(z.object({ sample_id: z.int().min(1), pad: pitch.optional() }))
      .min(1)
      .max(16)
      .optional(),
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    const repository = library(ctx);
    if ((input.voices === undefined) === (input.pads === undefined)) {
      throw new ToolInputError('pass voices (to pick samples) or pads (sample ids), not both');
    }
    let seed: number | undefined;
    let requested: { sample_id: number; pad?: number | undefined }[];
    if (input.voices === undefined) {
      requested = input.pads ?? [];
    } else {
      seed = input.seed ?? ctx.newSeed();
      requested = await pickByVoice(repository, input.voices, seed);
    }
    const samples = await Promise.all(
      requested.map(async (pad) => {
        const sample = await repository.get(pad.sample_id);
        if (sample === null) {
          throw new ToolInputError(
            `no sample with id ${String(pad.sample_id)}; use search_samples`,
          );
        }
        return sample;
      }),
    );
    let pads;
    try {
      pads = assignDrumPads(
        samples,
        requested.map((pad) => pad.pad),
      );
    } catch (error) {
      throw new ToolInputError((error as Error).message);
    }
    if (new Set(pads.map((pad) => pad.note)).size !== pads.length) {
      throw new ToolInputError('two pads ask for the same note');
    }
    // Sin track: se crea recién ahora, cuando ya se sabe que hay samples para todos los pads.
    const trackIndexValue =
      input.track_index ??
      (await ctx.gateway.createMidiTrack({ name: input.track_name })).trackIndex;
    const built = await ctx.gateway.buildDrumRack(
      trackIndexValue,
      pads.map((pad) => ({
        filePath: pad.sample.path,
        note: pad.note,
        name: pad.name,
        ...(pad.chokeGroup === undefined ? {} : { chokeGroup: pad.chokeGroup }),
      })),
    );
    return {
      track_index: trackIndexValue,
      ...(input.track_index === undefined ? { created_track: input.track_name } : {}),
      device_index: built.deviceIndex,
      pads: built.pads.map((pad) => ({
        pad: midiToNoteName(pad.note),
        name: pad.name,
        sample: pad.sample,
      })),
      undo_steps: built.undoSteps + (input.track_index === undefined ? 1 : 0),
      ...(seed === undefined ? {} : { seed }),
    };
  },
});

/** Un one-shot al azar por voz (reproducible por seed; los candidatos van ordenados por id). */
async function pickByVoice(
  repository: NonNullable<ToolContext['samples']>,
  voices: readonly DrumOneShot[],
  seed: number,
): Promise<{ sample_id: number }[]> {
  const random = createRandom(seed);
  const picked: { sample_id: number }[] = [];
  for (const voice of voices) {
    const candidates = (
      await repository.search({ kind: 'one-shot', drum: voice, limit: VOICE_CANDIDATES })
    ).sort((a, b) => a.id - b.id);
    const sample = candidates[Math.floor(random() * candidates.length)];
    if (sample === undefined) {
      throw new ToolInputError(`the library has no ${voice} one-shots; try search_samples`);
    }
    picked.push({ sample_id: sample.id });
  }
  return picked;
}

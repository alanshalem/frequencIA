import { z } from 'zod';

import { beatsPerBar } from '../../domain/model.js';
import { GatewayError } from '../../domain/ports.js';
import { BASS_PATTERN_NAMES, CHORD_RHYTHM_NAMES } from '../../domain/music/arrangers.js';
import type { BassPattern, ChordRhythm } from '../../domain/music/arrangers.js';
import { DRUM_STYLE_NAMES, type DrumStyleName } from '../../domain/music/drum-patterns.js';
import { parseChord, SCALE_NAMES, type Chord, type ScaleName } from '../../domain/music/harmony.js';
import {
  composeSong,
  MAX_SECTION_BARS,
  SECTION_KINDS,
  SONG_PARTS,
  type SongPart,
} from '../../domain/music/song.js';
import { SOUND_RECIPES, type SoundRecipeName } from '../../domain/sound/recipes.js';
import { defineTool, ToolInputError } from '../tool.js';
import { barAt, feel } from './shared.js';

const TRACK_NAMES: Record<SongPart, string> = {
  drums: 'Drums',
  bass: 'Bass',
  chords: 'Chords',
  riser: 'Riser',
};
// Drums no tiene receta: no hay una forma confiable de cargar un kit (se avisa con un hint).
const PART_RECIPES: Partial<Record<SongPart, SoundRecipeName>> = {
  bass: 'sub_bass',
  chords: 'dark_pad',
  riser: 'noise_riser',
};

export const composeSongTool = defineTool({
  name: 'compose_song',
  description:
    'Write a whole song into the Arrangement in one call: sections (intro, verse, build, ' +
    'drop, break, outro) with drums, bass, chords, fills, snare rolls, risers and a cut before ' +
    'each drop. Creates one new MIDI track per part (Drums, Bass, Chords, Riser) and, with ' +
    'sounds, a synth on each. Same seed = same song. One undo step per track, sound and clip.',
  inputSchema: z.object({
    style: z.enum(DRUM_STYLE_NAMES as [DrumStyleName, ...DrumStyleName[]]),
    key: z.string().min(1).max(3).describe('Tonic, e.g. "A", "F#", "Bb"'),
    scale: z.enum(SCALE_NAMES as [ScaleName, ...ScaleName[]]).default('minor'),
    progression: z
      .array(z.string().min(1).max(12))
      .min(1)
      .max(16)
      .describe('Roman numerals ("i","VI","VII") or chord names ("Am","F","G")'),
    bars_per_chord: z.int().min(1).max(16).default(1),
    sections: z
      .array(
        z.object({
          kind: z.enum(SECTION_KINDS),
          bars: z.int().min(1).max(MAX_SECTION_BARS),
        }),
      )
      .min(1)
      .max(32),
    start_bar: z.int().min(1).max(10000).default(1),
    tempo: z.number().min(20).max(999).optional().describe('Sets the Set tempo first'),
    bass_pattern: z.enum(BASS_PATTERN_NAMES as [BassPattern, ...BassPattern[]]).optional(),
    drop_chord_rhythm: z.enum(CHORD_RHYTHM_NAMES as [ChordRhythm, ...ChordRhythm[]]).optional(),
    sounds: z.boolean().default(true),
    seed: z.int().min(0).optional().describe('Reuse a previous seed to get the same song'),
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    let chords: Chord[];
    try {
      chords = input.progression.map((symbol) => parseChord(symbol, input.key, input.scale));
    } catch (error) {
      throw new ToolInputError((error as Error).message);
    }
    const info = await ctx.gateway.getSessionInfo();
    const perBar = beatsPerBar(info.timeSignature);
    const tempo = input.tempo ?? info.tempo;
    const seed = input.seed ?? ctx.newSeed();
    let plan;
    try {
      plan = composeSong({
        style: input.style,
        chords,
        barsPerChord: input.bars_per_chord,
        sections: input.sections,
        beatsPerBar: perBar,
        tempo,
        seed,
        ...(input.bass_pattern === undefined ? {} : { bassPattern: input.bass_pattern }),
        ...(input.drop_chord_rhythm === undefined
          ? {}
          : { dropChordRhythm: input.drop_chord_rhythm }),
      });
    } catch (error) {
      if (error instanceof RangeError) throw new ToolInputError(error.message);
      throw error;
    }

    const parts = SONG_PARTS.filter((part) => plan.clips.some((clip) => clip.part === part));
    const origin = (input.start_bar - 1) * perBar;
    const trackOf = new Map<SongPart, number>();
    const tracks: { part: SongPart; track_index: number; name: string }[] = [];
    const hints: string[] = [];
    let undoSteps = 0;
    let clips = 0;
    try {
      if (input.tempo !== undefined && input.tempo !== info.tempo) {
        await ctx.gateway.setTempo(input.tempo);
        undoSteps += 1;
      }
      for (const part of parts) {
        const created = await ctx.gateway.createMidiTrack({ name: TRACK_NAMES[part] });
        undoSteps += 1;
        trackOf.set(part, created.trackIndex);
        tracks.push({ part, track_index: created.trackIndex, name: created.name });
        if (!input.sounds) continue;
        const recipeName = PART_RECIPES[part];
        if (recipeName === undefined) {
          hints.push(
            'Drums has no kit yet: it will be silent until a Drum Rack kit is loaded ' +
              '(use load_instrument, e.g. "909 Core Kit")',
          );
          continue;
        }
        const recipe = SOUND_RECIPES[recipeName];
        const inserted = await ctx.gateway.insertDevice(
          created.trackIndex,
          recipe.instrument,
          0,
          recipe.changes,
        );
        undoSteps += inserted.undoSteps;
      }
      for (const [index, clip] of plan.clips.entries()) {
        const trackIndex = trackOf.get(clip.part);
        if (trackIndex === undefined) continue;
        // La batería ya trae su groove; bajo y acordes reciben el feel como en sus tools.
        const notes =
          clip.part === 'bass' || clip.part === 'chords'
            ? feel(clip.notes, { groove: undefined, tempo, seed: seed + index })
            : clip.notes;
        await ctx.gateway.createArrangementClip({
          trackIndex,
          time: origin + clip.start,
          length: clip.length,
          name: clip.name,
          notes,
        });
        undoSteps += 1;
        clips += 1;
      }
    } catch (error) {
      if (!(error instanceof GatewayError)) throw error;
      throw new GatewayError(
        error.code,
        `${error.message} (stopped after ${String(undoSteps)} undo steps: use undo ` +
          `${String(undoSteps)} times to revert what was already made)`,
      );
    }
    if (!input.sounds) {
      hints.push(
        'sounds was false: the tracks have no instrument (use design_sound / load_instrument)',
      );
    }
    hints.push('transport play_arrangement plays it');
    return {
      seed,
      sections: plan.sections.map((section) => ({
        name: section.name,
        kind: section.kind,
        from_bar: barAt(origin + section.start, perBar),
        to_bar: barAt(origin + section.start + section.length, perBar),
      })),
      tracks,
      clips,
      undo_steps: undoSteps,
      hints,
    };
  },
});

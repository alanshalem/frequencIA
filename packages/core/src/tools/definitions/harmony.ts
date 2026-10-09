import { z } from 'zod';

import { beatsPerBar } from '../../domain/model.js';
import {
  BASS_PATTERN_NAMES,
  CHORD_RHYTHM_NAMES,
  CHORD_VOICINGS,
  chordName,
  chordsFromNotes,
  arrangeBassline,
  arrangeChords,
  type BassPattern,
  type ChordRhythm,
  type ChordVoicing,
} from '../../domain/music/arrangers.js';
import { parseChord, SCALE_NAMES, type Chord, type ScaleName } from '../../domain/music/harmony.js';
import { createRandom } from '../../domain/music/random.js';
import { arrangementClip, groove, sceneIndex, startBar, trackIndex } from '../inputs.js';
import { defineTool, ToolInputError } from '../tool.js';
import { clipRef, createNoteClip, feel, instrumentHint, requireMidiTrack } from './shared.js';

// Fracción del espacio hasta la nota siguiente que suena cada nota del bajo, por patrón.
const BASS_GATE: Record<BassPattern, number> = {
  root: 0.97,
  octaves: 0.6,
  eighths: 0.6,
  offbeat: 0.45,
  syncopated: 0.7,
  walking: 0.95,
  rolling: 0.7,
  bounce: 0.55,
};
const BASS_VARIATION = 0.3;
// Acordes sostenidos: un poco de aire antes del siguiente.
const CHORD_LEGATO = 0.96;

const key = z.string().min(1).max(3).describe('Tonic, e.g. "A", "F#", "Bb"');
const scale = z.enum(SCALE_NAMES as [ScaleName, ...ScaleName[]]).default('minor');
const progression = z
  .array(z.string().min(1).max(12))
  .min(1)
  .max(16)
  .describe('Roman numerals ("i","VI","III","VII","V7") or chord names ("Am","F","G")');
const bars = z.int().min(1).max(64).default(4);
const barsPerChord = z.int().min(1).max(16).default(1).describe('How many bars each chord lasts');

function parseProgression(symbols: string[], tonic: string, mode: ScaleName): Chord[] {
  try {
    return symbols.map((symbol) => parseChord(symbol, tonic, mode));
  } catch (error) {
    throw new ToolInputError((error as Error).message);
  }
}

export const writeChordProgression = defineTool({
  name: 'write_chord_progression',
  description:
    'Write a chord progression as a new MIDI clip (voiced with smooth voice leading). ' +
    `Rhythms: ${CHORD_RHYTHM_NAMES.join(', ')} (stabs = syncopated short hits, offbeat = house stabs). ` +
    'Clip and notes are a single undo step.',
  inputSchema: z.object({
    track_index: trackIndex,
    scene_index: sceneIndex,
    start_bar: startBar,
    key,
    scale,
    progression,
    bars,
    bars_per_chord: barsPerChord,
    rhythm: z.enum(CHORD_RHYTHM_NAMES as [ChordRhythm, ...ChordRhythm[]]).default('sustain'),
    octave: z.int().min(1).max(6).default(3).describe('3 = around middle C (C3)'),
    voicing: z
      .enum(CHORD_VOICINGS as unknown as [ChordVoicing, ...ChordVoicing[]])
      .default('smooth')
      .describe('smooth = voice leading; close = root position; open = spread (pads)'),
    strum: z
      .number()
      .min(0)
      .max(80)
      .default(6)
      .describe('ms between voices, low to high (piano/guitar 15-40, pads 0-8)'),
    groove,
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    const info = await ctx.gateway.getSessionInfo();
    const track = requireMidiTrack(info, input.track_index);
    const chords = parseProgression(input.progression, input.key, input.scale);
    const perBar = beatsPerBar(info.timeSignature);
    const arranged = arrangeChords(chords, {
      bars: input.bars,
      beatsPerBar: perBar,
      barsPerChord: input.bars_per_chord,
      rhythm: input.rhythm,
      octave: input.octave,
      voicing: input.voicing,
      strum: (input.strum / 1000) * (info.tempo / 60),
      dynamics: true,
      legato: CHORD_LEGATO,
    });
    const notes = feel(arranged, { groove: input.groove, tempo: info.tempo, seed: ctx.newSeed() });
    const names = chords.map(chordName);
    const created = await createNoteClip(ctx, input, perBar, {
      length: input.bars * perBar,
      name: names.join(' '),
      notes,
    });
    const hints = instrumentHint(track, 'a keys or synth instrument');
    return {
      track_index: input.track_index,
      ...created.where,
      chords: names,
      notes_added: created.notesAdded,
      ...(hints.length > 0 ? { hints } : {}),
    };
  },
});

export const writeBassline = defineTool({
  name: 'write_bassline',
  description:
    'Write a bassline as a new MIDI clip, from a progression or following the chords of an ' +
    `existing clip (follow_chords_from). Patterns: ${BASS_PATTERN_NAMES.join(', ')}. ` +
    'Clip and notes are a single undo step.',
  inputSchema: z.object({
    track_index: trackIndex,
    scene_index: sceneIndex,
    start_bar: startBar,
    key,
    scale,
    progression: progression.optional(),
    follow_chords_from: z
      .object({
        track_index: trackIndex,
        scene_index: sceneIndex,
        arrangement_clip: arrangementClip,
      })
      .optional()
      .describe('Clip with chords to follow (one chord per bar), instead of progression'),
    pattern: z.enum(BASS_PATTERN_NAMES as [BassPattern, ...BassPattern[]]).default('root'),
    bars,
    bars_per_chord: barsPerChord,
    octave: z.int().min(0).max(3).default(1).describe('1 = around C1, the usual bass register'),
    gate: z
      .number()
      .min(0.1)
      .max(1)
      .optional()
      .describe('Note length: 0.2 staccato .. 1 legato. Default: per pattern'),
    variation: z
      .number()
      .min(0)
      .max(1)
      .default(BASS_VARIATION)
      .describe('Ghost notes and phrase-end jumps'),
    groove,
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    if ((input.progression === undefined) === (input.follow_chords_from === undefined)) {
      throw new ToolInputError('pass exactly one of progression or follow_chords_from');
    }
    const info = await ctx.gateway.getSessionInfo();
    const track = requireMidiTrack(info, input.track_index);
    const perBar = beatsPerBar(info.timeSignature);
    let chords: Chord[];
    let barsPerChord = input.bars_per_chord;
    if (input.follow_chords_from === undefined) {
      chords = parseProgression(input.progression ?? [], input.key, input.scale);
    } else {
      const source = input.follow_chords_from;
      const clip = await ctx.gateway.getClipNotes(source.track_index, clipRef(source));
      const sourceBars = Math.max(1, Math.round(clip.length / perBar));
      try {
        chords = chordsFromNotes(clip.notes, sourceBars, perBar);
      } catch (error) {
        throw new ToolInputError((error as Error).message);
      }
      barsPerChord = 1;
    }
    const seed = ctx.newSeed();
    const arranged = arrangeBassline(chords, {
      bars: input.bars,
      beatsPerBar: perBar,
      barsPerChord,
      pattern: input.pattern,
      octave: input.octave,
      gate: input.gate ?? BASS_GATE[input.pattern],
      accents: true,
      variation: input.variation,
      random: createRandom(seed),
    });
    const notes = feel(arranged, { groove: input.groove, tempo: info.tempo, seed });
    const created = await createNoteClip(ctx, input, perBar, {
      length: input.bars * perBar,
      name: `Bass ${input.pattern}`,
      notes,
    });
    const hints = instrumentHint(track, 'a bass instrument');
    return {
      track_index: input.track_index,
      ...created.where,
      chords: [...new Set(chords.map(chordName))],
      notes_added: created.notesAdded,
      ...(hints.length > 0 ? { hints } : {}),
    };
  },
});

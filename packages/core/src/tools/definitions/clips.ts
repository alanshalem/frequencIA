import { z } from 'zod';

import { beatsPerBar } from '../../domain/model.js';
import { midiToNoteName } from '../../domain/music/notes.js';
import { noteInput, sceneIndex, trackIndex } from '../inputs.js';
import { defineTool, ToolInputError } from '../tool.js';

const MAX_NOTES_SHOWN = 500;

export const createMidiClip = defineTool({
  name: 'create_midi_clip',
  description: 'Create an empty MIDI clip in a Session View clip slot. Length in bars.',
  inputSchema: z.object({
    track_index: trackIndex,
    scene_index: sceneIndex,
    bars: z.number().gt(0).max(256).default(4),
    name: z.string().min(1).max(200).optional(),
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    const { timeSignature } = await ctx.gateway.getSessionInfo();
    const created = await ctx.gateway.createMidiClip({
      trackIndex: input.track_index,
      sceneIndex: input.scene_index,
      length: input.bars * beatsPerBar(timeSignature),
      ...(input.name === undefined ? {} : { name: input.name }),
    });
    return {
      track_index: created.trackIndex,
      scene_index: created.sceneIndex,
      bars: input.bars,
      length_beats: created.length,
    };
  },
});

export const addNotes = defineTool({
  name: 'add_notes',
  description:
    'Add MIDI notes to an existing clip. Times are in beats from the clip start. For drums, ' +
    'chords or basslines prefer the higher-level music tools.',
  inputSchema: z.object({
    track_index: trackIndex,
    scene_index: sceneIndex,
    notes: z.array(noteInput).min(1).max(2000),
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => ({
    added: await ctx.gateway.addNotes(input.track_index, input.scene_index, input.notes),
  }),
});

export const getClipNotes = defineTool({
  name: 'get_clip_notes',
  description: 'Read the notes of a MIDI clip (pitch with note name, start and duration in beats).',
  inputSchema: z.object({ track_index: trackIndex, scene_index: sceneIndex }),
  destructive: false,
  mutates: false,
  handler: async (ctx, input) => {
    const clip = await ctx.gateway.getClipNotes(input.track_index, input.scene_index);
    return {
      length_beats: clip.length,
      note_count: clip.notes.length,
      notes: clip.notes.slice(0, MAX_NOTES_SHOWN).map((note) => ({
        pitch: note.pitch,
        name: midiToNoteName(note.pitch),
        start: note.startTime,
        duration: note.duration,
        velocity: Math.round(note.velocity),
        ...(note.mute ? { mute: true } : {}),
      })),
      ...(clip.notes.length > MAX_NOTES_SHOWN ? { truncated: true } : {}),
    };
  },
});

export const replaceClipNotes = defineTool({
  name: 'replace_clip_notes',
  description:
    'Replace all the notes of a MIDI clip with new ones (an empty list clears it). One undo ' +
    'step. Read the current notes with get_clip_notes first.',
  inputSchema: z.object({
    track_index: trackIndex,
    scene_index: sceneIndex,
    notes: z.array(noteInput).max(2000),
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    const result = await ctx.gateway.replaceNotes(
      input.track_index,
      input.scene_index,
      input.notes,
    );
    return { removed: result.removed, added: result.added };
  },
});

export const getClip = defineTool({
  name: 'get_clip',
  description: 'Details of a Session clip: name, length, loop (in beats), playing, note count.',
  inputSchema: z.object({ track_index: trackIndex, scene_index: sceneIndex }),
  destructive: false,
  mutates: false,
  handler: async (ctx, input) => {
    const clip = await ctx.gateway.getClip(input.track_index, input.scene_index);
    return {
      name: clip.name,
      type: clip.isMidi ? 'midi' : 'audio',
      length_beats: clip.length,
      looping: clip.looping,
      loop_start: clip.loopStart,
      loop_end: clip.loopEnd,
      ...(clip.isPlaying ? { playing: true } : {}),
      ...(clip.noteCount === null ? {} : { note_count: clip.noteCount }),
    };
  },
});

export const setClipLoop = defineTool({
  name: 'set_clip_loop',
  description:
    'Change the loop of a clip: looping on/off and loop start / end in beats (4 beats = one ' +
    'bar in 4/4). E.g. loop only the first 2 bars: loop_start 0, loop_end 8.',
  inputSchema: z.object({
    track_index: trackIndex,
    scene_index: sceneIndex,
    looping: z.boolean().optional(),
    loop_start: z.number().min(0).optional(),
    loop_end: z.number().gt(0).optional(),
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    if (
      input.looping === undefined &&
      input.loop_start === undefined &&
      input.loop_end === undefined
    ) {
      throw new ToolInputError('pass looping, loop_start or loop_end');
    }
    const loop = await ctx.gateway.setClipLoop(input.track_index, input.scene_index, {
      ...(input.looping === undefined ? {} : { looping: input.looping }),
      ...(input.loop_start === undefined ? {} : { loopStart: input.loop_start }),
      ...(input.loop_end === undefined ? {} : { loopEnd: input.loop_end }),
    });
    return {
      looping: loop.looping,
      loop_start: loop.loopStart,
      loop_end: loop.loopEnd,
      length_beats: loop.length,
    };
  },
});

export const fireClip = defineTool({
  name: 'fire_clip',
  description:
    'Launch a Session clip (it starts at the next launch quantization). Not an undo step.',
  inputSchema: z.object({ track_index: trackIndex, scene_index: sceneIndex }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    await ctx.gateway.fireClip(input.track_index, input.scene_index);
    return { fired: { track_index: input.track_index, scene_index: input.scene_index } };
  },
});

export const stopClip = defineTool({
  name: 'stop_clip',
  description: 'Stop the clips playing on a track. Not an undo step.',
  inputSchema: z.object({ track_index: trackIndex }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    await ctx.gateway.stopClip(input.track_index);
    return { stopped_track: input.track_index };
  },
});

export const duplicateClipToArrangement = defineTool({
  name: 'duplicate_clip_to_arrangement',
  description:
    'Copy a Session clip into the Arrangement View, starting at a bar (bar 1 = song start), ' +
    'optionally repeated back to back. Each copy is one undo step. Use it to lay out a song ' +
    'from scenes, e.g. intro clips at bar 1, drop clips at bar 17.',
  inputSchema: z.object({
    track_index: trackIndex,
    scene_index: sceneIndex,
    start_bar: z.int().min(1).max(10000).default(1).describe('1 = start of the song, as in Live'),
    repeat: z.int().min(1).max(64).default(1).describe('How many copies, back to back'),
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    const [info, clip] = await Promise.all([
      ctx.gateway.getSessionInfo(),
      ctx.gateway.getClip(input.track_index, input.scene_index),
    ]);
    const perBar = beatsPerBar(info.timeSignature);
    const start = (input.start_bar - 1) * perBar;
    let end = start;
    for (let i = 0; i < input.repeat; i += 1) {
      const placed = await ctx.gateway.duplicateClipToArrangement(
        input.track_index,
        input.scene_index,
        start + i * clip.length,
      );
      end = placed.endTime;
    }
    return {
      track_index: input.track_index,
      copies: input.repeat,
      from_bar: input.start_bar,
      to_bar: 1 + end / perBar,
      undo_steps: input.repeat,
    };
  },
});

export const createAudioClip = defineTool({
  name: 'create_audio_clip',
  description:
    'Put an audio file (absolute path on this computer) on an audio track: in a Session slot ' +
    '(scene_index) or in the Arrangement at a bar (start_bar). Pass exactly one of them.',
  inputSchema: z.object({
    track_index: trackIndex,
    file_path: z.string().min(1).max(1000).describe('Absolute path, e.g. C:/Samples/loop.wav'),
    scene_index: z.int().min(0).optional(),
    start_bar: z.int().min(1).max(10000).optional().describe('1 = start of the song'),
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    if ((input.scene_index === undefined) === (input.start_bar === undefined)) {
      throw new ToolInputError('pass exactly one of scene_index or start_bar');
    }
    let at: { sceneIndex: number } | { time: number };
    if (input.scene_index === undefined) {
      const { timeSignature } = await ctx.gateway.getSessionInfo();
      at = { time: ((input.start_bar ?? 1) - 1) * beatsPerBar(timeSignature) };
    } else {
      at = { sceneIndex: input.scene_index };
    }
    const clip = await ctx.gateway.createAudioClip(input.track_index, input.file_path, at);
    return { track_index: input.track_index, name: clip.name, length_beats: clip.length };
  },
});

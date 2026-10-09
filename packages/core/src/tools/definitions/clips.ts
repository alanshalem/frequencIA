import { z } from 'zod';

import { beatsPerBar } from '../../domain/model.js';
import { midiToNoteName } from '../../domain/music/notes.js';
import { noteInput, sceneIndex, trackIndex } from '../inputs.js';
import { defineTool } from '../tool.js';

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

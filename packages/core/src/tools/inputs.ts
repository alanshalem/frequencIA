import { z } from 'zod';

import type { Note } from '../domain/model.js';
import { parsePitch } from '../domain/music/notes.js';

// Fragmentos de input compartidos por varias tools. Las descripciones las lee el LLM.

export const trackIndex = z
  .int()
  .min(0)
  .describe('Track index, as listed by get_session_info (0 = first track)');

export const sceneIndex = z
  .int()
  .min(0)
  .default(0)
  .describe('Scene / clip slot index in Session View (0 = first scene)');

export const pitch = z
  .union([z.int().min(0).max(127), z.string()])
  .describe('MIDI number or note name like "C3" (C3 = 60; in a Drum Rack C1 = 36 = kick)')
  .transform((value, ctx) => {
    try {
      return parsePitch(value);
    } catch (error) {
      ctx.addIssue({ code: 'custom', message: (error as Error).message });
      return z.NEVER;
    }
  });

export const noteInput = z
  .object({
    pitch,
    start: z.number().min(0).describe('Start, in beats (quarter notes) from the clip start'),
    duration: z.number().gt(0).describe('Length in beats (0.25 = a sixteenth)'),
    velocity: z.number().min(1).max(127).default(100),
    mute: z.boolean().default(false),
  })
  .transform((note): Note => ({
    pitch: note.pitch,
    startTime: note.start,
    duration: note.duration,
    velocity: note.velocity,
    mute: note.mute,
  }));

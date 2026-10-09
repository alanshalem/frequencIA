import { z } from 'zod';

import type { Note } from '../domain/model.js';
import { GROOVE_NAMES, type GrooveName } from '../domain/music/groove.js';
import { parsePitch } from '../domain/music/notes.js';

// Fragmentos de input compartidos por varias tools. Las descripciones las lee el LLM.

// Sin descripción: el prompt explica los índices una vez (se repetían en casi todas las tools).
export const trackIndex = z.int().min(0);

/** Escena / slot de Session View; 0 = la primera. */
export const sceneIndex = z.int().min(0).default(0);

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

// Sin descripción (el prompt las explica una vez): reemplazan a scene_index.
/** Feel: micro-timing por instrumento, swing y acentos (el prompt explica los nombres). */
export const groove = z.enum(GROOVE_NAMES as [GrooveName, ...GrooveName[]]).optional();

/** Un clip del Arrangement, por su índice en get_arrangement. */
export const arrangementClip = z.int().min(0).optional();
/** Compás del Arrangement donde va un clip nuevo (1 = inicio de la canción). */
export const startBar = z.int().min(1).max(10000).optional();

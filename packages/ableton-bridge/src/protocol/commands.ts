import { z } from 'zod';

// Espejo en zod de protocol/schemas/commands/*.schema.json ($defs.params / $defs.result).
// El test de contrato verifica que acepten y rechacen exactamente los mismos fixtures.

const index = z.int().min(0);
const name = z.string().min(1).max(200);
const color = z.string().regex(/^#[0-9A-F]{6}$/);
const device = z.strictObject({ name: z.string(), class_name: z.string() });

const track = z.strictObject({
  index,
  name: z.string(),
  type: z.enum(['midi', 'audio', 'group']),
  color,
  group_index: index.nullable(),
  mute: z.boolean(),
  solo: z.boolean(),
  arm: z.boolean().nullable(),
  devices: z.array(device),
});

const returnTrack = z.strictObject({
  index,
  name: z.string(),
  color,
  mute: z.boolean(),
  solo: z.boolean(),
  devices: z.array(device),
});

const note = z.strictObject({
  pitch: z.int().min(0).max(127),
  start_time: z.number().min(0),
  duration: z.number().gt(0),
  velocity: z.number().min(1).max(127).optional(),
  mute: z.boolean().optional(),
});

const noteRead = z.strictObject({
  pitch: z.int().min(0).max(127),
  start_time: z.number(),
  duration: z.number(),
  velocity: z.number(),
  mute: z.boolean(),
});

const clipSlot = { track_index: index, scene_index: index };

export const commands = {
  hello: {
    params: z.strictObject({ token: z.string().min(1).max(256).optional() }),
    result: z.strictObject({
      live_version: z.strictObject({
        major: z.int().min(0),
        minor: z.int().min(0),
        bugfix: z.int().min(0),
      }),
      script_version: z.string().min(1),
      protocol_version: z.int().min(1),
      capabilities: z.array(z.string()),
      commands: z.array(z.string()),
    }),
  },
  get_session_info: {
    params: z.strictObject({}),
    result: z.strictObject({
      tempo: z.number(),
      time_signature: z.strictObject({ numerator: z.int().min(1), denominator: z.int().min(1) }),
      is_playing: z.boolean(),
      tracks: z.array(track),
      return_tracks: z.array(returnTrack),
      scenes: z.array(z.strictObject({ index, name: z.string() })),
      selected_track: z
        .strictObject({ kind: z.enum(['track', 'return', 'master']), index: index.nullable() })
        .nullable(),
    }),
  },
  set_tempo: {
    params: z.strictObject({ tempo: z.number().min(20).max(999) }),
    result: z.strictObject({ tempo: z.number() }),
  },
  create_midi_track: {
    params: z.strictObject({ index: z.int().min(-1).optional(), name: name.optional() }),
    result: z.strictObject({ track_index: index, name: z.string() }),
  },
  create_midi_clip: {
    params: z.strictObject({
      ...clipSlot,
      length: z.number().gt(0).max(4096),
      name: name.optional(),
      notes: z.array(note).min(1).max(10000).optional(),
    }),
    result: z.strictObject({
      ...clipSlot,
      length: z.number(),
      name: z.string(),
      notes_added: z.int().min(0),
    }),
  },
  add_notes: {
    params: z.strictObject({ ...clipSlot, notes: z.array(note).min(1).max(10000) }),
    result: z.strictObject({ added: z.int().min(0) }),
  },
  get_clip_notes: {
    params: z.strictObject(clipSlot),
    result: z.strictObject({ length: z.number(), notes: z.array(noteRead) }),
  },
  undo: {
    params: z.strictObject({}),
    result: z.strictObject({ undone: z.boolean() }),
  },
} as const satisfies Record<string, { params: z.ZodType; result: z.ZodType }>;

export type CommandName = keyof typeof commands;
export type CommandParams<C extends CommandName> = z.input<(typeof commands)[C]['params']>;
export type CommandResult<C extends CommandName> = z.output<(typeof commands)[C]['result']>;

export type HelloResult = CommandResult<'hello'>;
export type SessionInfo = CommandResult<'get_session_info'>;
export type Note = z.input<typeof note>;
export type ClipNotes = CommandResult<'get_clip_notes'>;

export function isCommandName(value: string): value is CommandName {
  return Object.hasOwn(commands, value);
}

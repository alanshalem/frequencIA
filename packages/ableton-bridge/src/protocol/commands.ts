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

export const BROWSER_CATEGORIES = [
  'instruments',
  'drums',
  'sounds',
  'audio_effects',
  'midi_effects',
] as const;
const browserCategory = z.enum(BROWSER_CATEGORIES);

const parameter = z.strictObject({
  index,
  name: z.string(),
  value: z.number(),
  min: z.number(),
  max: z.number(),
  is_quantized: z.boolean(),
  is_enabled: z.boolean(),
  display: z.string(),
  options: z.array(z.string()).optional(),
});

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
  rename_track: {
    params: z.strictObject({ track_index: index, name }),
    result: z.strictObject({ track_index: index, name: z.string() }),
  },
  set_track_color: {
    params: z.strictObject({ track_index: index, color: z.string().regex(/^#[0-9A-Fa-f]{6}$/) }),
    result: z.strictObject({ track_index: index, color }),
  },
  insert_device: {
    params: z.strictObject({
      track_index: index,
      device_name: z.string().min(1).max(100),
      device_index: z.int().min(-1).optional(),
    }),
    result: z.strictObject({
      track_index: index,
      device_index: index,
      name: z.string(),
      class_name: z.string(),
    }),
  },
  browser_search: {
    params: z.strictObject({
      query: z.string().min(1).max(200),
      category: browserCategory.optional(),
      limit: z.int().min(1).max(50).optional(),
    }),
    result: z.strictObject({
      items: z.array(
        z.strictObject({
          name: z.string(),
          uri: z.string(),
          category: browserCategory,
          path: z.string(),
          is_device: z.boolean(),
        }),
      ),
      complete: z.boolean(),
      indexed: z.int().min(0),
    }),
  },
  load_browser_item: {
    params: z.strictObject({ track_index: index, uri: z.string().min(1).max(2000) }),
    result: z.strictObject({ track_index: index, loaded: z.string(), devices: z.array(device) }),
  },
  get_device_parameters: {
    params: z.strictObject({ track_index: index, device_index: index }),
    result: z.strictObject({
      track_index: index,
      device_index: index,
      name: z.string(),
      class_name: z.string(),
      parameters: z.array(parameter),
    }),
  },
  set_device_parameter: {
    params: z.strictObject({
      track_index: index,
      device_index: index,
      parameter_index: index,
      value: z.number().optional(),
      display_value: z.string().min(1).max(60).optional(),
    }),
    result: z.strictObject({
      parameter_index: index,
      name: z.string(),
      value: z.number(),
      display: z.string(),
      previous_display: z.string(),
    }),
  },
  set_device_on: {
    params: z.strictObject({ track_index: index, device_index: index, on: z.boolean() }),
    result: z.strictObject({ device_index: index, name: z.string(), on: z.boolean() }),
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

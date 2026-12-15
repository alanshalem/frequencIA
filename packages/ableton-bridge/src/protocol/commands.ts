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
/** Un track, un return o el master: exactamente uno. */
const deviceHost = {
  track_index: index.optional(),
  return_index: index.optional(),
  master: z.literal(true).optional(),
};
const parameterChange = z.strictObject({
  parameter_index: index.optional(),
  names: z.array(z.string().min(1).max(60)).min(1).max(8).optional(),
  value: z.number().optional(),
  display_value: z.string().min(1).max(60).optional(),
  optional: z.boolean().optional(),
});
const changedParameters = z.array(
  z.strictObject({ name: z.string(), display: z.string(), previous_display: z.string() }),
);
const skippedParameters = z.array(z.strictObject({ name: z.string(), reason: z.string() }));
const nullableString = z.string().nullable();
const nullableNumber = z.number().nullable();
const auditRouting = z.strictObject({ type: nullableString, channel: nullableString });
const auditValue = z.strictObject({ value: nullableNumber, display: nullableString });
const auditClip = { name: z.string(), file_path: nullableString, sample_rate: nullableNumber };
const auditEntry = z.strictObject({
  index,
  kind: z.enum(['track', 'return', 'master']),
  name: z.string(),
  color: z
    .string()
    .regex(/^#[0-9A-F]{6}$/)
    .nullable(),
  is_group: z.boolean(),
  group_index: index.nullable(),
  mute: z.boolean().nullable(),
  solo: z.boolean().nullable(),
  input_routing: auditRouting,
  output_routing: auditRouting,
  volume: auditValue,
  pan: auditValue,
  sends: z.array(
    z.strictObject({
      index,
      return_name: z.string(),
      value: nullableNumber,
      display: nullableString,
    }),
  ),
  devices: z.array(
    z.strictObject({
      index,
      name: z.string(),
      class_name: z.string(),
      is_on: z.boolean().nullable(),
      latency_in_samples: nullableNumber,
      latency_in_ms: nullableNumber,
    }),
  ),
  session_clips: z.array(z.strictObject({ scene_index: index, ...auditClip })),
  arrangement_clips: z.array(
    z.strictObject({
      arrangement_index: index,
      start_time: z.number(),
      end_time: z.number(),
      ...auditClip,
    }),
  ),
});
const meterLevel = z.strictObject({ index, name: z.string(), level: z.number().min(0) });
/** Un clip de Session (scene_index) o del Arrangement (arrangement_index): exactamente uno. */
const clipRef = {
  track_index: index,
  scene_index: index.optional(),
  arrangement_index: index.optional(),
};

export const BROWSER_CATEGORIES = [
  'instruments',
  'drums',
  'sounds',
  'audio_effects',
  'midi_effects',
  'user_library',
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

const nullableBoolean = z.boolean().nullable();
const level = z.string().min(1).max(30);

const mixer = z.strictObject({
  volume: z.string(),
  pan: z.string(),
  sends: z.array(z.strictObject({ index, return_name: z.string(), level: z.string() })),
  mute: nullableBoolean,
  solo: nullableBoolean,
  arm: nullableBoolean,
});

const parameterRef = z.strictObject({
  device_index: index.optional(),
  parameter_index: index.optional(),
  mixer: z.enum(['volume', 'pan', 'send']).optional(),
  send_index: index.optional(),
});

const arrangementTime = z.number().min(0).max(1576800);
const arrangementLoop = z.strictObject({
  enabled: z.boolean(),
  start: z.number(),
  length: z.number(),
});
const arrangementView = z.enum(['arrangement', 'session']).nullable();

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
    params: z.strictObject({ ...clipRef, notes: z.array(note).min(1).max(10000) }),
    result: z.strictObject({ added: z.int().min(0) }),
  },
  get_clip_notes: {
    params: z.strictObject(clipRef),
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
      ...deviceHost,
      device_name: z.string().min(1).max(100),
      device_index: z.int().min(-1).optional(),
      parameters: z.array(parameterChange).min(1).max(64).optional(),
    }),
    result: z.strictObject({
      track_index: index.nullable(),
      device_index: index,
      name: z.string(),
      class_name: z.string(),
      changed: changedParameters.optional(),
      skipped: skippedParameters.optional(),
      undo_steps: z.int().min(1).optional(),
    }),
  },
  set_device_parameters: {
    params: z.strictObject({
      ...deviceHost,
      device_index: index,
      changes: z.array(parameterChange).min(1).max(64),
    }),
    result: z.strictObject({
      device_index: index,
      name: z.string(),
      changed: changedParameters,
      skipped: skippedParameters,
    }),
  },
  set_sidechain: {
    params: z.strictObject({
      track_index: index,
      device_index: index,
      source_track_index: index.nullable(),
    }),
    result: z.strictObject({
      device_index: index,
      name: z.string(),
      source: z.string().nullable(),
      enabled: z.boolean(),
      undo_steps: z.int().min(1).optional(),
    }),
  },
  get_meters: {
    params: z.strictObject({}),
    result: z.strictObject({
      is_playing: z.boolean(),
      tracks: z.array(meterLevel),
      returns: z.array(meterLevel),
      master: z.number().min(0),
    }),
  },
  get_session_audit: {
    params: z.strictObject({}),
    result: z.strictObject({
      tracks: z.array(auditEntry),
      returns: z.array(auditEntry),
      master: auditEntry,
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
    params: z.strictObject({
      track_index: index,
      uri: z.string().min(1).max(2000),
      device_index: index.optional(),
    }),
    result: z.strictObject({
      track_index: index,
      loaded: z.string(),
      device_index: index.optional(),
      devices: z.array(device),
    }),
  },
  delete_device: {
    params: z.strictObject({ ...deviceHost, device_index: index }),
    result: z.strictObject({
      track_index: index.nullable(),
      device_index: index,
      name: z.string(),
      device_count: z.int().min(0),
    }),
  },
  get_device_parameters: {
    params: z.strictObject({ ...deviceHost, device_index: index }),
    result: z.strictObject({
      track_index: index.nullable(),
      device_index: index,
      name: z.string(),
      class_name: z.string(),
      parameters: z.array(parameter),
    }),
  },
  set_device_parameter: {
    params: z.strictObject({
      ...deviceHost,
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
    params: z.strictObject({ ...deviceHost, device_index: index, on: z.boolean() }),
    result: z.strictObject({ device_index: index, name: z.string(), on: z.boolean() }),
  },
  set_time_signature: {
    params: z.strictObject({
      numerator: z.int().min(1).max(99),
      denominator: z.union([1, 2, 4, 8, 16].map((value) => z.literal(value))),
    }),
    result: z.strictObject({ numerator: z.int().min(1), denominator: z.int().min(1) }),
  },
  set_playback: {
    params: z.strictObject({ playing: z.boolean() }),
    result: z.strictObject({ playing: z.boolean() }),
  },
  create_scene: {
    params: z.strictObject({ index: z.int().min(-1).optional(), name: name.optional() }),
    result: z.strictObject({ scene_index: index, name: z.string() }),
  },
  fire_scene: {
    params: z.strictObject({ scene_index: index }),
    result: z.strictObject({ scene_index: index }),
  },
  create_audio_track: {
    params: z.strictObject({ index: z.int().min(-1).optional(), name: name.optional() }),
    result: z.strictObject({ track_index: index, name: z.string() }),
  },
  create_return_track: {
    params: z.strictObject({ name: name.optional() }),
    result: z.strictObject({ return_index: index, name: z.string() }),
  },
  delete_track: {
    params: z.strictObject({ track_index: index }),
    result: z.strictObject({ deleted: z.string(), track_count: index }),
  },
  get_track: {
    params: z.strictObject({ track_index: index }),
    result: z.strictObject({
      index,
      name: z.string(),
      type: z.enum(['midi', 'audio', 'group']),
      mixer,
      devices: z.array(
        z.strictObject({
          index,
          name: z.string(),
          class_name: z.string(),
          is_on: nullableBoolean,
        }),
      ),
      clips: z.array(
        z.strictObject({
          scene_index: index,
          name: z.string(),
          length: z.number(),
          is_midi: z.boolean(),
          is_playing: z.boolean(),
        }),
      ),
      arrangement_clips: z.array(
        z.strictObject({ name: z.string(), start_time: z.number(), end_time: z.number() }),
      ),
    }),
  },
  set_mixer: {
    params: z.strictObject({
      track_index: index.optional(),
      return_index: index.optional(),
      master: z.literal(true).optional(),
      volume: level.optional(),
      pan: z.number().min(-1).max(1).optional(),
      sends: z.array(z.strictObject({ index, level })).min(1).max(12).optional(),
      mute: z.boolean().optional(),
      solo: z.boolean().optional(),
      arm: z.boolean().optional(),
    }),
    result: mixer,
  },
  get_clip: {
    params: z.strictObject(clipRef),
    result: z.strictObject({
      track_index: index,
      scene_index: index.nullable(),
      arrangement_index: index.nullable(),
      name: z.string(),
      length: z.number(),
      is_midi: z.boolean(),
      looping: z.boolean(),
      loop_start: z.number(),
      loop_end: z.number(),
      start_marker: z.number(),
      end_marker: z.number(),
      is_playing: z.boolean(),
      note_count: z.int().min(0).nullable(),
    }),
  },
  replace_notes: {
    params: z.strictObject({ ...clipRef, notes: z.array(note).max(10000) }),
    result: z.strictObject({ removed: index, added: index }),
  },
  set_clip_loop: {
    params: z.strictObject({
      ...clipRef,
      looping: z.boolean().optional(),
      loop_start: z.number().min(0).optional(),
      loop_end: z.number().gt(0).optional(),
    }),
    result: z.strictObject({
      looping: z.boolean(),
      loop_start: z.number(),
      loop_end: z.number(),
      length: z.number(),
    }),
  },
  fire_clip: {
    params: z.strictObject(clipSlot),
    result: z.strictObject(clipSlot),
  },
  stop_clip: {
    params: z.strictObject({ track_index: index }),
    result: z.strictObject({ track_index: index }),
  },
  duplicate_clip_to_arrangement: {
    params: z.strictObject({ ...clipRef, time: arrangementTime }),
    result: z.strictObject({ track_index: index, start_time: z.number(), end_time: z.number() }),
  },
  create_audio_clip: {
    params: z.strictObject({
      track_index: index,
      file_path: z.string().min(1).max(1000),
      scene_index: index.optional(),
      time: arrangementTime.optional(),
    }),
    result: z.strictObject({ track_index: index, name: z.string(), length: z.number() }),
  },
  set_clip_envelope: {
    params: z.strictObject({
      ...clipRef,
      parameter: parameterRef,
      points: z
        .array(
          z.strictObject({
            time: z.number().min(0),
            value: z.number().optional(),
            display_value: z.string().min(1).max(60).optional(),
          }),
        )
        .min(1)
        .max(256),
      step: z.number().gt(0).max(4).optional(),
    }),
    result: z.strictObject({
      parameter: z.string(),
      steps: index,
      first: z.string(),
      last: z.string(),
      kept_envelopes: index.nullable().optional(),
    }),
  },
  build_drum_rack: {
    params: z.strictObject({
      track_index: index,
      pads: z
        .array(
          z.strictObject({
            file_path: z.string().min(1).max(1000),
            note: z.int().min(0).max(127),
            name: z.string().min(1).max(60).optional(),
            choke_group: z.int().min(0).max(16).optional(),
          }),
        )
        .min(1)
        .max(16),
    }),
    result: z.strictObject({
      track_index: index,
      device_index: index,
      pads: z.array(
        z.strictObject({ note: z.int().min(0).max(127), name: z.string(), sample: z.string() }),
      ),
      undo_steps: z.int().min(1),
    }),
  },
  load_sample: {
    params: z.strictObject({
      track_index: index,
      file_path: z.string().min(1).max(1000),
      one_shot: z.boolean().optional(),
    }),
    result: z.strictObject({
      track_index: index,
      device_index: index,
      sample: z.string(),
      undo_steps: z.int().min(1),
    }),
  },
  create_arrangement_clip: {
    params: z.strictObject({
      track_index: index,
      time: arrangementTime,
      length: z.number().gt(0).max(4096),
      name: name.optional(),
      notes: z.array(note).min(1).max(10000).optional(),
    }),
    result: z.strictObject({
      track_index: index,
      arrangement_index: index,
      start_time: z.number(),
      end_time: z.number(),
      name: z.string(),
      notes_added: index,
    }),
  },
  get_arrangement: {
    params: z.strictObject({}),
    result: z.strictObject({
      song_length: z.number(),
      current_time: z.number(),
      loop: arrangementLoop,
      view: arrangementView,
      cue_points: z.array(z.strictObject({ name: z.string(), time: z.number() })),
      tracks: z.array(
        z.strictObject({
          track_index: index,
          name: z.string(),
          clips: z.array(
            z.strictObject({
              arrangement_index: index,
              name: z.string(),
              start_time: z.number(),
              end_time: z.number(),
              is_midi: z.boolean(),
              muted: z.boolean(),
            }),
          ),
        }),
      ),
    }),
  },
  delete_arrangement_clip: {
    params: z.strictObject({ track_index: index, arrangement_index: index }),
    result: z.strictObject({ deleted: z.string(), start_time: z.number(), end_time: z.number() }),
  },
  set_arrangement: {
    params: z.strictObject({
      view: z.enum(['arrangement', 'session']).optional(),
      time: arrangementTime.optional(),
      loop_enabled: z.boolean().optional(),
      loop_start: arrangementTime.optional(),
      loop_length: z.number().gt(0).max(1576800).optional(),
      back_to_arrangement: z.literal(true).optional(),
    }),
    result: z.strictObject({
      view: arrangementView,
      current_time: z.number(),
      loop: arrangementLoop,
    }),
  },
  clear_clip_envelope: {
    params: z.strictObject({ ...clipRef, parameter: parameterRef }),
    result: z.strictObject({
      parameter: z.string(),
      kept_envelopes: index.nullable().optional(),
    }),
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

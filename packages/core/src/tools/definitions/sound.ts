import { z } from 'zod';

import { beatsPerBar, type DeviceHost, type Note } from '../../domain/model.js';
import { DRUM_VOICES } from '../../domain/music/drums.js';
import { SIXTEENTH, sortNotes } from '../../domain/music/rhythm.js';
import {
  EFFECT_CHAIN_NAMES,
  EFFECT_CHAINS,
  INSTRUMENT_CLASS,
  INSTRUMENT_CLASSES,
  SIDECHAIN_DEVICES,
  SOUND_RECIPE_NAMES,
  SOUND_RECIPES,
  type EffectChainName,
  type SoundRecipeName,
} from '../../domain/sound/recipes.js';
import { trackIndex } from '../inputs.js';
import { defineTool, ToolInputError, type ToolContext } from '../tool.js';
import { barAt, requireMidiTrack } from './shared.js';

export const designSound = defineTool({
  name: 'design_sound',
  description:
    'Turn a track into a ready sound in one undo step: loads the recipe synth (Operator or ' +
    'Wavetable) on an empty track, or reshapes that synth if the track has it.',
  inputSchema: z.object({
    track_index: trackIndex,
    recipe: z.enum(SOUND_RECIPE_NAMES as [SoundRecipeName, ...SoundRecipeName[]]),
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    const info = await ctx.gateway.getSessionInfo();
    const track = requireMidiTrack(info, input.track_index);
    const recipe = SOUND_RECIPES[input.recipe];
    const wanted = INSTRUMENT_CLASS[recipe.instrument];
    const index = track.devices.findIndex((device) => device.className === wanted);
    if (index === -1) {
      const other = track.devices.find((device) => INSTRUMENT_CLASSES.has(device.className));
      if (other !== undefined) {
        throw new ToolInputError(
          `track ${String(input.track_index)} already plays "${other.name}"; ${input.recipe} ` +
            `needs ${recipe.instrument}. Pick a recipe for ${other.name}'s synth, use another ` +
            'track, or ask the user before replacing the instrument',
        );
      }
      const inserted = await ctx.gateway.insertDevice(
        input.track_index,
        recipe.instrument,
        0,
        recipe.changes,
      );
      return soundResult(
        input.recipe,
        recipe.instrument,
        inserted.undoSteps,
        inserted.changed,
        inserted.skipped,
      );
    }
    const result = await ctx.gateway.setDeviceParameters(input.track_index, index, recipe.changes);
    return soundResult(input.recipe, recipe.instrument, 1, result.changed, result.skipped);
  },
});

function soundResult(
  recipe: string,
  instrument: string,
  undoSteps: number,
  changed: { name: string }[] = [],
  skipped: { name: string }[] = [],
): Record<string, unknown> {
  return {
    recipe,
    instrument,
    parameters_set: changed.length,
    ...(skipped.length > 0 ? { skipped: skipped.map((skip) => skip.name) } : {}),
    undo_steps: undoSteps,
  };
}

export const addEffects = defineTool({
  name: 'add_effects',
  description:
    'Add a tuned chain of native effects to a track, a return track or the master. ' +
    'sidechain_from ducks the chain compressor with another track (the kick). One undo step ' +
    'per device.',
  inputSchema: z.object({
    track_index: trackIndex.optional(),
    return_index: z.int().min(0).optional(),
    master: z.literal(true).optional(),
    chain: z.enum(EFFECT_CHAIN_NAMES as [EffectChainName, ...EffectChainName[]]),
    sidechain_from: trackIndex.optional(),
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    const targets = [input.track_index, input.return_index, input.master].filter(
      (value) => value !== undefined,
    );
    if (targets.length !== 1) {
      throw new ToolInputError('pass exactly one of track_index, return_index or master');
    }
    const host: DeviceHost =
      input.track_index ??
      (input.return_index === undefined ? { master: true } : { returnIndex: input.return_index });
    const chain = EFFECT_CHAINS[input.chain];
    const compressor = chain.devices.findIndex((device) => SIDECHAIN_DEVICES.has(device.device));
    if (input.sidechain_from !== undefined) {
      if (input.track_index === undefined) {
        throw new ToolInputError('sidechain_from works on regular tracks (track_index)');
      }
      if (compressor === -1) {
        throw new ToolInputError(
          `the ${input.chain} chain has no compressor; sidechain-ready chains: ` +
            EFFECT_CHAIN_NAMES.filter((name) =>
              EFFECT_CHAINS[name].devices.some((device) => SIDECHAIN_DEVICES.has(device.device)),
            ).join(', '),
        );
      }
    }
    const added: string[] = [];
    const skipped: string[] = [];
    let undoSteps = 0;
    let compressorIndex = -1;
    for (const [position, device] of chain.devices.entries()) {
      const inserted = await ctx.gateway.insertDevice(host, device.device, -1, device.changes);
      added.push(inserted.name);
      undoSteps += inserted.undoSteps;
      skipped.push(...(inserted.skipped ?? []).map((skip) => `${inserted.name}: ${skip.name}`));
      if (position === compressor) compressorIndex = inserted.deviceIndex;
    }
    let sidechain: string | undefined;
    let sidechainSteps = 0;
    if (input.sidechain_from !== undefined && input.track_index !== undefined) {
      const routed = await ctx.gateway.setSidechain(
        input.track_index,
        compressorIndex,
        input.sidechain_from,
      );
      sidechain = routed.source ?? undefined;
      sidechainSteps = routed.undoSteps;
    }
    return {
      chain: input.chain,
      devices: added,
      ...(sidechain === undefined ? {} : { sidechain_from: sidechain }),
      ...(skipped.length > 0 ? { skipped } : {}),
      undo_steps: undoSteps + sidechainSteps,
    };
  },
});

// Pico objetivo (dBFS en el medidor) por rol, deducido del nombre del track.
const ROLE_TARGETS: [RegExp, string, number][] = [
  [/kick|drum|beat|909|808/i, 'drums', -6],
  [/sub|bass|bajo|growl|reese/i, 'bass', -8],
  [/lead|vox|vocal|voz|hook|melod/i, 'lead', -9],
  [/key|piano|chord|acorde|stab|pluck|arp|bell/i, 'keys', -11],
  [/perc|hat|clap|snare|shaker|rim|top/i, 'percussion', -12],
  [/pad|string|cuerda|atmo|texture/i, 'pad', -14],
  [/fx|riser|noise|blip|laser|sweep|impact/i, 'fx', -16],
];
const DEFAULT_TARGET = -12;
const MAX_CUT = -12;
const MAX_BOOST = 6;
const SAMPLE_EVERY_MS = 100;
const SETTLE_MS = 800;

function roleOf(name: string): { role: string; target: number } {
  const found = ROLE_TARGETS.find(([pattern]) => pattern.test(name));
  return found === undefined
    ? { role: 'other', target: DEFAULT_TARGET }
    : { role: found[1], target: found[2] };
}

function faderDb(text: string): number | null {
  const match = /(-?\d+(?:\.\d+)?)\s*dB/.exec(text);
  return match === null ? null : Number(match[1]);
}

const sleep = (ctx: ToolContext, ms: number): Promise<void> =>
  ctx.sleep === undefined
    ? new Promise((resolve) => {
        setTimeout(resolve, ms);
      })
    : ctx.sleep(ms);

export const balanceMix = defineTool({
  name: 'balance_mix',
  description:
    'Set the faders by ear: plays a few seconds, measures each track and balances the roles ' +
    'named in the track names (drums loudest, then bass, lead, keys, percussion, pads, FX). ' +
    'from_bar plays the Arrangement from a bar where every part sounds (the drop). Use it ' +
    'after parts and effects. One undo step per fader.',
  inputSchema: z.object({
    seconds: z.number().min(2).max(10).default(4),
    from_bar: z.int().min(1).max(10000).optional(),
    track_indexes: z.array(trackIndex).min(1).max(64).optional().describe('Default: all'),
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    const info = await ctx.gateway.getSessionInfo();
    const wasPlaying = info.isPlaying;
    // Desde un compás del Arrangement: Play arranca desde el marcador de inicio, así que se
    // arranca y después se salta; al final la posición vuelve a donde estaba.
    const previous =
      input.from_bar === undefined || wasPlaying ? null : await ctx.gateway.getArrangement();
    if (!wasPlaying) await ctx.gateway.setPlayback(true);
    if (previous !== null && input.from_bar !== undefined) {
      await ctx.gateway.setArrangement({
        time: (input.from_bar - 1) * beatsPerBar(info.timeSignature),
        backToArrangement: true,
      });
    }
    const peaks = new Map<number, number>();
    try {
      await sleep(ctx, SETTLE_MS);
      const samples = Math.round((input.seconds * 1000) / SAMPLE_EVERY_MS);
      for (let i = 0; i < samples; i += 1) {
        const meters = await ctx.gateway.getMeters();
        for (const track of meters.tracks) {
          peaks.set(track.index, Math.max(peaks.get(track.index) ?? 0, track.level));
        }
        await sleep(ctx, SAMPLE_EVERY_MS);
      }
    } finally {
      if (!wasPlaying) await ctx.gateway.setPlayback(false);
      if (previous !== null) await ctx.gateway.setArrangement({ time: previous.currentTime });
    }
    const wanted = new Set(input.track_indexes ?? info.tracks.map((track) => track.index));
    const changes: Record<string, unknown>[] = [];
    const silent: string[] = [];
    for (const track of info.tracks) {
      if (!wanted.has(track.index) || track.type === 'group') continue;
      const peak = peaks.get(track.index) ?? 0;
      if (peak <= 0.001) {
        silent.push(track.name);
        continue;
      }
      // TODO(verify-lom): se asume que output_meter_level es amplitud lineal (1 = 0 dBFS).
      const measured = 20 * Math.log10(peak);
      const { role, target } = roleOf(track.name);
      const adjust = Math.min(MAX_BOOST, Math.max(MAX_CUT, target - measured));
      if (Math.abs(adjust) < 1) continue;
      const current = faderDb((await ctx.gateway.getTrack(track.index)).mixer.volume);
      if (current === null) continue;
      const next = Math.round(Math.min(6, Math.max(-60, current + adjust)) * 10) / 10;
      const result = await ctx.gateway.setMixer(
        { kind: 'track', index: track.index },
        { volume: `${String(next)} dB` },
      );
      changes.push({
        track: track.name,
        role,
        peak_db: Math.round(measured * 10) / 10,
        from: `${String(current)} dB`,
        to: result.volume,
      });
    }
    return {
      changed: changes,
      ...(silent.length > 0 ? { silent } : {}),
      undo_steps: changes.length,
      ...(peaks.size === 0 ? { hint: 'nothing was playing; fire a scene or add clips first' } : {}),
    };
  },
});

const TRANSITIONS = ['kick_out', 'snare_roll', 'crash'] as const;
type Transition = (typeof TRANSITIONS)[number];

export const addTransition = defineTool({
  name: 'add_transition',
  description:
    "Edit a drum track's Arrangement clip into the section at at_bar: kick_out (no kick the " +
    'bar before), snare_roll (rising roll the bar before), crash (on its first beat). One undo ' +
    'step.',
  inputSchema: z.object({
    track_index: trackIndex,
    at_bar: z.int().min(2).max(10000),
    kind: z.enum(TRANSITIONS),
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    const [info, arrangement] = await Promise.all([
      ctx.gateway.getSessionInfo(),
      ctx.gateway.getArrangement(),
    ]);
    requireMidiTrack(info, input.track_index);
    const perBar = beatsPerBar(info.timeSignature);
    const section = (input.at_bar - 1) * perBar;
    // kick_out y snare_roll editan el compás anterior; crash, el primer beat de la sección.
    const at = input.kind === 'crash' ? section : section - perBar;
    const clips = arrangement.tracks.find((track) => track.trackIndex === input.track_index)?.clips;
    const clip = clips?.find((candidate) => candidate.startTime <= at && candidate.endTime > at);
    if (clip === undefined) {
      throw new ToolInputError(
        `track ${String(input.track_index)} has no Arrangement clip at bar ` +
          `${String(barAt(at, perBar))}; lay out the song first (arrange_scenes)`,
      );
    }
    const ref = { arrangementIndex: clip.arrangementIndex };
    const { notes } = await ctx.gateway.getClipNotes(input.track_index, ref);
    const start = at - clip.startTime;
    const edited = editTransition(input.kind, notes, start, Math.min(perBar, clip.endTime - at));
    await ctx.gateway.replaceNotes(input.track_index, ref, edited.notes);
    return {
      kind: input.kind,
      at_bar: input.at_bar,
      notes_removed: edited.removed,
      notes_added: edited.added,
      undo_steps: 1,
    };
  },
});

function editTransition(
  kind: Transition,
  notes: Note[],
  start: number,
  length: number,
): { notes: Note[]; removed: number; added: number } {
  const inWindow = (note: Note): boolean =>
    note.startTime >= start - 1e-6 && note.startTime < start + length - 1e-6;
  if (kind === 'kick_out') {
    const kept = notes.filter((note) => !(note.pitch === DRUM_VOICES.kick && inWindow(note)));
    return { notes: kept, removed: notes.length - kept.length, added: 0 };
  }
  if (kind === 'crash') {
    const crash: Note = {
      pitch: DRUM_VOICES.crash,
      startTime: start,
      duration: 1,
      velocity: 110,
      mute: false,
    };
    return { notes: sortNotes([...notes, crash]), removed: 0, added: 1 };
  }
  // Redoble: semicorcheas que crecen, y fusas en el último beat.
  const roll: Note[] = [];
  const steps = Math.round(length / SIXTEENTH);
  for (let step = 0; step < steps; step += 1) {
    const time = start + step * SIXTEENTH;
    const progress = step / Math.max(1, steps - 1);
    const velocity = Math.round(50 + progress * 70);
    const lastBeat = time >= start + length - 1 - 1e-6;
    const hits = lastBeat ? [time, time + SIXTEENTH / 2] : [time];
    for (const hit of hits) {
      roll.push({
        pitch: DRUM_VOICES.snare,
        startTime: hit,
        duration: lastBeat ? SIXTEENTH / 2 : SIXTEENTH,
        velocity,
        mute: false,
      });
    }
  }
  const kept = notes.filter((note) => !(note.pitch === DRUM_VOICES.snare && inWindow(note)));
  return {
    notes: sortNotes([...kept, ...roll]),
    removed: notes.length - kept.length,
    added: roll.length,
  };
}

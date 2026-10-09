import { z } from 'zod';

import type { MixerState, MixerTarget, ReturnTrackSummary } from '../../domain/model.js';
import { defineTool, ToolInputError } from '../tool.js';

/** Volumen y niveles: un número son dB; un texto, como lo muestra Live ("-6 dB", "-inf"). */
const level = z
  .union([z.number().min(-70).max(6), z.string().min(1).max(30)])
  .describe('dB as a number (-6 = -6 dB, 0 = unity) or text like Live shows it ("-inf dB")');

function levelText(value: number | string): string {
  if (typeof value === 'number') return `${String(value)} dB`;
  return /^\s*-?inf/i.test(value) && !/db/i.test(value) ? '-inf dB' : value;
}

/** Paneo como en Live: -50 (50L) .. 0 (C) .. 50 (50R), o el texto "25L" / "C" / "30R". */
export function panValue(pan: number | string): number {
  if (typeof pan === 'number') {
    if (pan < -50 || pan > 50) throw new ToolInputError('pan must be between -50 (L) and 50 (R)');
    return pan / 50;
  }
  // Los modelos a veces mandan el número como texto ("-18") o con comillas de más ("\"18L\"").
  const text = pan
    .trim()
    .replace(/^["']+|["']+$/g, '')
    .trim()
    .toUpperCase();
  if (text === 'C' || text === 'CENTER') return 0;
  if (/^[-+]?\d+(\.\d+)?$/.test(text)) return panValue(Number(text));
  const match = /^(\d{1,2})\s*([LR])$/.exec(text);
  const amount = Number(match?.[1]);
  if (match === null || amount > 50) {
    throw new ToolInputError(`pan "${pan}" is not like "25L", "C" or "30R"`);
  }
  return (match[2] === 'L' ? -amount : amount) / 50;
}

/** Send por índice (0 = A), por letra ("A") o por nombre del return ("A-Reverb", "reverb"). */
export function sendIndex(send: number | string, returns: readonly ReturnTrackSummary[]): number {
  if (typeof send === 'number') return send;
  const wanted = send.trim().toLowerCase();
  if (/^[a-l]$/.test(wanted)) return wanted.charCodeAt(0) - 97;
  const matches = returns.filter((track) => track.name.toLowerCase().includes(wanted));
  const [only] = matches;
  if (matches.length === 1 && only !== undefined) return only.index;
  const names = returns.map((track) => track.name).join(', ') || 'none';
  throw new ToolInputError(
    matches.length === 0
      ? `no return track matches "${send}" (returns: ${names})`
      : `"${send}" matches several return tracks: ${matches.map((t) => t.name).join(', ')}`,
  );
}

export function compactMixer(mixer: MixerState): Record<string, unknown> {
  return {
    volume: mixer.volume,
    pan: mixer.pan,
    ...(mixer.sends.length > 0
      ? {
          sends: mixer.sends.map((send) => ({
            send: send.returnName || String.fromCharCode(65 + send.index),
            level: send.level,
          })),
        }
      : {}),
    ...(mixer.mute === true ? { mute: true } : {}),
    ...(mixer.solo === true ? { solo: true } : {}),
    ...(mixer.arm === true ? { arm: true } : {}),
  };
}

export const setMixer = defineTool({
  name: 'set_mixer',
  description:
    'Change the mixer of a track, a return track or the master (pass exactly one of ' +
    'track_index, return_index or master): volume and send levels in dB, pan, mute, solo, ' +
    'arm. All changes are one undo step.',
  inputSchema: z.object({
    track_index: z.int().min(0).optional(),
    return_index: z.int().min(0).optional().describe('Return track index (0 = A)'),
    master: z.literal(true).optional(),
    volume: level.optional(),
    pan: z
      .union([z.number(), z.string().min(1).max(10)])
      .optional()
      .describe('-50 (hard left) .. 0 (center) .. 50 (hard right), or "25L" / "C" / "30R"'),
    sends: z
      .array(
        z.object({
          send: z
            .union([z.int().min(0), z.string().min(1).max(100)])
            .describe('Send index (0 = A), letter ("A") or return track name ("Reverb")'),
          level,
        }),
      )
      .min(1)
      .max(12)
      .optional(),
    mute: z.boolean().optional(),
    solo: z.boolean().optional(),
    arm: z.boolean().optional().describe('Record-arm (tracks only)'),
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
    const target: MixerTarget =
      input.track_index !== undefined
        ? { kind: 'track', index: input.track_index }
        : input.return_index !== undefined
          ? { kind: 'return', index: input.return_index }
          : { kind: 'master' };
    const returns =
      input.sends === undefined ? [] : (await ctx.gateway.getSessionInfo()).returnTracks;
    const mixer = await ctx.gateway.setMixer(target, {
      ...(input.volume === undefined ? {} : { volume: levelText(input.volume) }),
      ...(input.pan === undefined ? {} : { pan: panValue(input.pan) }),
      ...(input.sends === undefined
        ? {}
        : {
            sends: input.sends.map((send) => ({
              index: sendIndex(send.send, returns),
              level: levelText(send.level),
            })),
          }),
      ...(input.mute === undefined ? {} : { mute: input.mute }),
      ...(input.solo === undefined ? {} : { solo: input.solo }),
      ...(input.arm === undefined ? {} : { arm: input.arm }),
    });
    return {
      target: target.kind === 'master' ? 'master' : `${target.kind} ${String(target.index)}`,
      ...compactMixer(mixer),
    };
  },
});

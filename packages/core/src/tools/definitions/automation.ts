import { z } from 'zod';

import type { ParameterRef, ParameterTarget, ReturnTrackSummary } from '../../domain/model.js';
import type { AbletonGateway } from '../../domain/ports.js';
import {
  QUANTIZE_GRID_NAMES,
  QUANTIZE_GRIDS,
  type QuantizeGrid,
} from '../../domain/music/transform.js';
import { sceneIndex, trackIndex } from '../inputs.js';
import { defineTool, ToolInputError } from '../tool.js';
import { resolveParameter } from './devices.js';
import { panValue, sendIndex } from './mixer.js';

const target = {
  device_index: z.int().min(0).optional(),
  parameter: z
    .union([z.int().min(0), z.string().min(1).max(80)])
    .optional()
    .describe('Device parameter name or index (with device_index)'),
  mixer: z.enum(['volume', 'pan', 'send']).optional().describe("Or the track's own mixer"),
  send: z
    .union([z.int().min(0), z.string().min(1).max(100)])
    .optional()
    .describe('For mixer "send": index (0 = A), letter or return track name'),
};

type TargetInput = {
  [K in keyof typeof target]?: z.output<(typeof target)[K]>;
};

interface ResolvedTarget {
  ref: ParameterRef;
  /** Convierte el valor que pasó el modelo al que entiende el protocolo. */
  toValue: (value: number | string) => ParameterTarget;
}

const asLiveText = (value: number | string): ParameterTarget =>
  typeof value === 'number' ? { value } : { displayValue: value };

const asDecibels = (value: number | string): ParameterTarget => ({
  displayValue: typeof value === 'number' ? `${String(value)} dB` : value,
});

async function resolveTarget(
  gateway: AbletonGateway,
  trackIndexValue: number,
  input: TargetInput,
): Promise<ResolvedTarget> {
  const byDevice = input.device_index !== undefined || input.parameter !== undefined;
  if (byDevice === (input.mixer !== undefined)) {
    throw new ToolInputError('pass device_index + parameter, or mixer');
  }
  if (input.mixer === undefined) {
    if (input.device_index === undefined || input.parameter === undefined) {
      throw new ToolInputError('pass both device_index and parameter');
    }
    const device = await gateway.getDeviceParameters(trackIndexValue, input.device_index);
    return {
      ref: {
        deviceIndex: input.device_index,
        parameterIndex: resolveParameter(device.parameters, input.parameter),
      },
      toValue: asLiveText,
    };
  }
  if (input.mixer === 'pan') {
    return { ref: { mixer: 'pan' }, toValue: (value) => ({ value: panValue(value) }) };
  }
  if (input.mixer === 'volume') return { ref: { mixer: 'volume' }, toValue: asDecibels };
  if (input.send === undefined) throw new ToolInputError('mixer "send" needs send');
  let returns: ReturnTrackSummary[] = [];
  if (typeof input.send === 'string') returns = (await gateway.getSessionInfo()).returnTracks;
  return {
    ref: { mixer: 'send', sendIndex: sendIndex(input.send, returns) },
    toValue: asDecibels,
  };
}

export const writeClipAutomation = defineTool({
  name: 'write_clip_automation',
  description:
    'Automate a parameter inside a Session clip (replaces its previous automation): a device ' +
    'parameter (device_index + parameter) or the track mixer (volume, pan, send). Points are ' +
    'beats from the clip start; between points the value ramps linearly, before the first and ' +
    'after the last it holds. Values: as Live shows them ("800 Hz", "-6 dB") or, for volume ' +
    'and sends, a number in dB; pan -50..50. E.g. filter sweep over 4 bars: points ' +
    '[{beat:0,value:"200 Hz"},{beat:16,value:"8 kHz"}]. One undo step.',
  inputSchema: z.object({
    track_index: trackIndex,
    scene_index: sceneIndex,
    ...target,
    points: z
      .array(
        z.object({
          beat: z.number().min(0),
          value: z.union([z.number(), z.string().min(1).max(60)]),
        }),
      )
      .min(1)
      .max(256),
    resolution: z
      .enum(QUANTIZE_GRID_NAMES as [QuantizeGrid, ...QuantizeGrid[]])
      .default('1/16')
      .describe('Size of the steps that draw ramps'),
  }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    const resolved = await resolveTarget(ctx.gateway, input.track_index, input);
    const written = await ctx.gateway.setClipEnvelope(
      input.track_index,
      input.scene_index,
      resolved.ref,
      input.points.map((point) => ({ time: point.beat, value: resolved.toValue(point.value) })),
      QUANTIZE_GRIDS[input.resolution],
    );
    return {
      parameter: written.parameter,
      points: input.points.length,
      from: written.first,
      to: written.last,
    };
  },
});

export const clearClipAutomation = defineTool({
  name: 'clear_clip_automation',
  description:
    'Remove the automation of one parameter inside a Session clip (same target fields as ' +
    'write_clip_automation). One undo step.',
  inputSchema: z.object({ track_index: trackIndex, scene_index: sceneIndex, ...target }),
  destructive: false,
  mutates: true,
  handler: async (ctx, input) => {
    const resolved = await resolveTarget(ctx.gateway, input.track_index, input);
    return {
      cleared: await ctx.gateway.clearClipEnvelope(
        input.track_index,
        input.scene_index,
        resolved.ref,
      ),
    };
  },
});

import { describe, expect, it } from 'vitest';

import type { ParameterChangeSpec } from '../model.js';
import LIVE_PARAMETERS from './live-12.4.1-parameters.json' with { type: 'json' };
import { EFFECT_CHAINS, INSTRUMENT_CLASS, SOUND_RECIPES } from './recipes.js';

type Dumped = ([string, string] | [string, string, string[]])[];
const DUMP = LIVE_PARAMETERS as unknown as Record<
  string,
  { class_name: string; parameters: Dumped }
>;

// Familia de unidades: "4.00 s" y "300 ms" son lo mismo para Live.
function unit(text: string): string {
  const match = /(kHz|Hz|dB|%|ms|s|st|ct|: 1)\s*$/.exec(text.trim());
  const found = match?.[1] ?? '';
  if (found === 'kHz') return 'Hz';
  if (found === 'ms') return 's';
  return found;
}

function check(device: string, changes: readonly ParameterChangeSpec[]): string[] {
  const parameters = DUMP[device]?.parameters;
  if (parameters === undefined) return [`${device}: not in the dump`];
  const problems: string[] = [];
  for (const change of changes) {
    const names = typeof change.parameter === 'number' ? [] : change.parameter;
    const found = parameters.find(([name]) => names.includes(name));
    const wanted = 'displayValue' in change.value ? change.value.displayValue : '';
    if (found === undefined) {
      problems.push(`${device}: no parameter ${names.join(' / ')}`);
      continue;
    }
    const [name, shown, options] = found;
    if (options !== undefined) {
      if (!options.includes(wanted)) problems.push(`${device}: ${name} has no option "${wanted}"`);
    } else if (unit(wanted) !== unit(shown) && !/^-?inf/.test(shown)) {
      problems.push(`${device}: ${name} "${wanted}" does not match its unit ("${shown}")`);
    }
  }
  return problems;
}

describe('sound recipes and effect chains', () => {
  it('only use parameters and values that exist in Live 12.4.1', () => {
    const problems = [
      ...Object.values(SOUND_RECIPES).flatMap((recipe) => check(recipe.instrument, recipe.changes)),
      ...Object.values(EFFECT_CHAINS).flatMap((chain) =>
        chain.devices.flatMap((device) => check(device.device, device.changes)),
      ),
    ];
    expect(problems).toEqual([]);
  });

  it('knows the class name of each recipe instrument', () => {
    for (const [instrument, className] of Object.entries(INSTRUMENT_CLASS)) {
      expect(DUMP[instrument]?.class_name).toBe(className);
    }
  });

  it('every change is optional, so another Live version skips instead of failing', () => {
    const all = [
      ...Object.values(SOUND_RECIPES).flatMap((recipe) => recipe.changes),
      ...Object.values(EFFECT_CHAINS).flatMap((chain) =>
        chain.devices.flatMap((device) => device.changes),
      ),
    ];
    expect(all.every((change) => change.optional === true)).toBe(true);
  });
});

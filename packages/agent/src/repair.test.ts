import { describe, expect, it } from 'vitest';

import { canonicalToolName } from './repair.js';

const TOOLS = ['create_track', 'write_drum_pattern'];

describe('canonicalToolName', () => {
  it.each([
    ['create_track', 'create_track'],
    ['functions.create_track', 'create_track'],
    ['func=functions.create_track', 'create_track'],
    ['write_drum_pattern<|channel|>commentary', 'write_drum_pattern'],
    ['tools: create_track', 'create_track'],
    ['delete_everything', null],
    ['functions.unknown', null],
  ])('%s → %s', (name, expected) => {
    expect(canonicalToolName(name, TOOLS)).toBe(expected);
  });
});

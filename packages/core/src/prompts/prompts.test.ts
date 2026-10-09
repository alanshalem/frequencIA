import { describe, expect, it } from 'vitest';

import { FakeAbletonGateway } from '../testing/fake-gateway.js';
import { buildInstructions, loadProducerPrompt } from './index.js';

describe('producer prompt', () => {
  it('is versioned and states the core rules', () => {
    const prompt = loadProducerPrompt();
    expect(prompt).toMatch(/^<!-- producer-prompt v\d+ -->/);
    for (const rule of ['Read before acting', 'Keep everything editable', 'Ask before deleting']) {
      expect(prompt).toContain(rule);
    }
  });

  it('appends the current set as compact JSON', async () => {
    const session = await new FakeAbletonGateway({ tracks: [{ name: 'Drums' }] }).getSessionInfo();
    const instructions = buildInstructions('PROMPT', session);
    expect(instructions.startsWith('PROMPT\n\n## Current set\n\n')).toBe(true);
    const json = JSON.parse(instructions.split('## Current set')[1] ?? '') as {
      tracks: { name: string }[];
    };
    expect(json.tracks[0]?.name).toBe('Drums');
  });
});

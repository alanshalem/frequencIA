import { describe, expect, it } from 'vitest';

import { FakeAbletonGateway } from '../testing/fake-gateway.js';
import { buildUserTurn, loadProducerPrompt, requestFromUserTurn } from './index.js';

describe('producer prompt', () => {
  it('is versioned and states the core rules', () => {
    const prompt = loadProducerPrompt();
    expect(prompt).toMatch(/^<!-- producer-prompt v\d+ -->/);
    for (const rule of ['Read before acting', 'Keep everything editable', 'Ask before deleting']) {
      expect(prompt).toContain(rule);
    }
    expect(prompt).toContain('<current_set>');
  });
});

describe('user turn', () => {
  it('puts the current set before the request, as compact JSON', async () => {
    const session = await new FakeAbletonGateway({ tracks: [{ name: 'Drums' }] }).getSessionInfo();
    const turn = buildUserTurn('subí el tempo', session);
    expect(turn.startsWith('<current_set>\n{')).toBe(true);
    expect(turn.endsWith('</current_set>\n\nsubí el tempo')).toBe(true);
    const json = JSON.parse(turn.split('\n')[1] ?? '') as { tracks: { name: string }[] };
    expect(json.tracks[0]?.name).toBe('Drums');
  });

  it('recovers the request for display, leaving other text untouched', async () => {
    const session = await new FakeAbletonGateway().getSessionInfo();
    expect(requestFromUserTurn(buildUserTurn('hola', session))).toBe('hola');
    expect(requestFromUserTurn('sin estado')).toBe('sin estado');
  });
});

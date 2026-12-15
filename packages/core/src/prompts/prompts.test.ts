import { describe, expect, it } from 'vitest';

import { FakeAbletonGateway } from '../testing/fake-gateway.js';
import { COMPACT_EXCLUDED } from '../tools/index.js';
import {
  buildMcpInstructions,
  buildUserTurn,
  loadMcpPrompt,
  loadProducerPrompt,
  producerPromptFor,
  requestFromUserTurn,
} from './index.js';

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

describe('MCP instructions', () => {
  it('has its own rules plus the musical sections of the producer prompt', () => {
    const instructions = buildMcpInstructions(loadMcpPrompt(), loadProducerPrompt());
    expect(instructions).toMatch(/^<!-- mcp-instructions v\d+ -->/);
    expect(instructions).toContain('Call `get_session_info` before changing the set');
    expect(instructions).toContain('## Making tracks sound');
    expect(instructions).toContain('## Limits');
    // Lo que solo tiene sentido en el agente de la app no llega a MCP.
    expect(instructions).not.toContain('<current_set>');
    expect(instructions).not.toContain('plan_first');
  });

  it('fails loudly if the producer prompt loses the shared sections', () => {
    expect(() => buildMcpInstructions('rules', '# other')).toThrow(/Making tracks sound/);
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

  it('marks plan-first turns and still recovers the plain request', async () => {
    const session = await new FakeAbletonGateway().getSessionInfo();
    const turn = buildUserTurn('armá un tema', session, { planFirst: true });
    expect(turn).toContain('</current_set>\n<mode>plan_first</mode>\n\narmá un tema');
    expect(requestFromUserTurn(turn)).toBe('armá un tema');
  });
});

describe('producerPromptFor', () => {
  const prompt = 'A\n<!-- full -->\n- `balance_mix` sets the faders.\n<!-- /full -->\nB\n';

  it('keeps full-only lines (without the marks) for the full tool set', () => {
    expect(producerPromptFor(prompt)).toBe('A\n- `balance_mix` sets the faders.\nB\n');
  });

  it('drops them for the compact set', () => {
    expect(producerPromptFor(prompt, { compact: true })).toBe('A\nB\n');
  });

  it('the real prompt only mentions compact-excluded tools inside full-only blocks', () => {
    const compact = producerPromptFor(loadProducerPrompt(), { compact: true });
    for (const name of COMPACT_EXCLUDED) expect(compact).not.toContain(`\`${name}\``);
    expect(compact).not.toMatch(/<!-- \/?full -->/);
  });
});

describe('listen-and-correct guidance', () => {
  it('tells the model Live cannot render audio and how to use analyze_mix', () => {
    const prompt = loadProducerPrompt();
    expect(prompt).toContain('## Listening to the mix');
    expect(prompt).toContain("Live's API cannot render audio");
    expect(prompt).toContain('`analyze_mix`');
  });

  it('is dropped from the compact prompt (the tool is not there) but reaches MCP', () => {
    expect(producerPromptFor(loadProducerPrompt(), { compact: true })).not.toContain('analyze_mix');
    expect(buildMcpInstructions(loadMcpPrompt(), loadProducerPrompt())).toContain('analyze_mix');
  });
});

describe('technical mix report guidance', () => {
  it('is versioned past v9 and tells the model to call mix_report for a technical review', () => {
    const prompt = loadProducerPrompt();
    expect(Number(/^<!-- producer-prompt v(\d+) -->/.exec(prompt)?.[1])).toBeGreaterThanOrEqual(10);
    expect(prompt).toContain('## Technical mix report');
    expect(prompt).toContain('`mix_report`');
    expect(prompt).toContain('by severity');
    expect(prompt).toContain('Do not change the set');
  });

  it('is dropped from the compact prompt (the tool is not there) but reaches MCP', () => {
    expect(producerPromptFor(loadProducerPrompt(), { compact: true })).not.toContain('mix_report');
    expect(buildMcpInstructions(loadMcpPrompt(), loadProducerPrompt())).toContain('mix_report');
  });
});

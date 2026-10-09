import type { ModelMessage } from 'ai';
import { describe, expect, it } from 'vitest';

import { compactHistory } from './history.js';

const state = '<current_set>\n{"tempo":120}\n</current_set>\n\n';

const turn = (request: string, reply: string | null, tool = 'create_track'): ModelMessage[] => [
  { role: 'user', content: `${state}${request}` },
  {
    role: 'assistant',
    content: [
      { type: 'reasoning', text: 'pienso' },
      { type: 'tool-call', toolCallId: request, toolName: tool, input: {} },
    ],
  },
  {
    role: 'tool',
    content: [
      {
        type: 'tool-result',
        toolCallId: request,
        toolName: tool,
        output: { type: 'json', value: { ok: true } },
      },
    ],
  },
  ...(reply === null
    ? []
    : [{ role: 'assistant' as const, content: [{ type: 'text' as const, text: reply }] }]),
];

describe('compactHistory', () => {
  it('keeps the last turn whole and reduces earlier ones to request and answer', () => {
    const messages = [...turn('uno', 'hecho uno'), ...turn('dos', 'hecho dos')];
    expect(compactHistory(messages)).toEqual([
      { role: 'user', content: 'uno' },
      { role: 'assistant', content: 'hecho uno' },
      ...turn('dos', 'hecho dos'),
    ]);
  });

  it('names the tools when an earlier turn ended without text', () => {
    const messages = [...turn('uno', null, 'write_drum_pattern'), ...turn('dos', 'ok')];
    expect(compactHistory(messages).slice(0, 2)).toEqual([
      { role: 'user', content: 'uno' },
      { role: 'assistant', content: '(used write_drum_pattern)' },
    ]);
  });

  it('keeps a turn waiting for approval intact (it is the last one)', () => {
    const pending = turn('borrá', null, 'delete_track');
    expect(compactHistory(pending)).toEqual(pending);
  });

  it('leaves an empty or single-turn history untouched', () => {
    expect(compactHistory([])).toEqual([]);
    expect(compactHistory(turn('uno', 'ok'))).toEqual(turn('uno', 'ok'));
  });
});

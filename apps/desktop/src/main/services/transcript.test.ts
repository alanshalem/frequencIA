import { buildUserTurn } from '@frequencia/core';
import { FakeAbletonGateway } from '@frequencia/core/testing';
import type { ModelMessage } from 'ai';
import { describe, expect, it } from 'vitest';

import { toTranscript } from './transcript';

describe('toTranscript', () => {
  it('shows the request without the injected set state, then text, reasoning and tools', async () => {
    const session = await new FakeAbletonGateway().getSessionInfo();
    const messages: ModelMessage[] = [
      { role: 'user', content: buildUserTurn('creá un beat', session, { planFirst: true }) },
      {
        role: 'assistant',
        content: [
          { type: 'reasoning', text: 'necesito un track' },
          {
            type: 'tool-call',
            toolCallId: 'c1',
            toolName: 'create_midi_track',
            input: { name: 'Drums' },
          },
          { type: 'tool-call', toolCallId: 'c2', toolName: 'set_tempo', input: { bpm: 5 } },
        ],
      },
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 'c1',
            toolName: 'create_midi_track',
            output: { type: 'json', value: { track_index: 0, name: 'Drums' } },
          },
          {
            type: 'tool-result',
            toolCallId: 'c2',
            toolName: 'set_tempo',
            output: {
              type: 'json',
              value: { error: { code: 'INVALID_INPUT', message: 'bpm: Too small' } },
            },
          },
        ],
      },
      { role: 'assistant', content: [{ type: 'text', text: 'Listo.' }] },
    ];

    expect(toTranscript(messages)).toEqual([
      { kind: 'user', id: '0-user', text: 'creá un beat' },
      { kind: 'reasoning', id: '1-0', text: 'necesito un track' },
      {
        kind: 'tool',
        id: 'c1',
        name: 'create_midi_track',
        input: { name: 'Drums' },
        status: 'ok',
        output: { track_index: 0, name: 'Drums' },
      },
      {
        kind: 'tool',
        id: 'c2',
        name: 'set_tempo',
        input: { bpm: 5 },
        status: 'error',
        error: { code: 'INVALID_INPUT', message: 'bpm: Too small' },
      },
      { kind: 'assistant', id: '3-0', text: 'Listo.' },
    ]);
  });

  it('tracks approvals: pending, then denied', () => {
    const pending: ModelMessage[] = [
      { role: 'user', content: 'borrá Vox' },
      {
        role: 'assistant',
        content: [
          {
            type: 'tool-call',
            toolCallId: 'c1',
            toolName: 'delete_track',
            input: { track_index: 3 },
          },
          { type: 'tool-approval-request', approvalId: 'a1', toolCallId: 'c1' },
        ],
      },
    ];
    expect(toTranscript(pending)[1]).toMatchObject({
      status: 'awaiting-approval',
      approvalId: 'a1',
    });

    const denied: ModelMessage[] = [
      ...pending,
      {
        role: 'tool',
        content: [{ type: 'tool-approval-response', approvalId: 'a1', approved: false }],
      },
    ];
    expect(toTranscript(denied)[1]).toMatchObject({ status: 'denied' });
  });

  it('skips empty text and accepts plain string assistant content', () => {
    expect(
      toTranscript([
        { role: 'assistant', content: [{ type: 'text', text: '  ' }] },
        { role: 'assistant', content: 'hola' },
      ]),
    ).toEqual([{ kind: 'assistant', id: '1-text', text: 'hola' }]);
  });
});

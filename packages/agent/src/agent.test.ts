import { defineTool, getSessionInfo, ToolRegistry } from '@frequencia/core';
import { FakeAbletonGateway, FakeReportStore } from '@frequencia/core/testing';
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { ProducerAgent, type AgentEvent } from './agent.js';

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 5, text: 5, reasoning: undefined },
};

let callCounter = 0;

function toolCalls(...calls: { name: string; input: unknown }[]) {
  return {
    stream: simulateReadableStream({
      chunks: [
        { type: 'stream-start' as const, warnings: [] },
        ...calls.map((call) => ({
          type: 'tool-call' as const,
          toolCallId: `call-${String((callCounter += 1))}`,
          toolName: call.name,
          input: JSON.stringify(call.input),
        })),
        {
          type: 'finish' as const,
          finishReason: { unified: 'tool-calls' as const, raw: undefined },
          usage,
        },
      ],
    }),
  };
}

function text(content: string, chunkDelayInMs?: number) {
  return {
    stream: simulateReadableStream({
      ...(chunkDelayInMs === undefined ? {} : { chunkDelayInMs }),
      chunks: [
        { type: 'stream-start' as const, warnings: [] },
        { type: 'reasoning-start' as const, id: 'r' },
        { type: 'reasoning-delta' as const, id: 'r', delta: 'thinking...' },
        { type: 'reasoning-end' as const, id: 'r' },
        { type: 'text-start' as const, id: 't' },
        { type: 'text-delta' as const, id: 't', delta: content },
        { type: 'text-end' as const, id: 't' },
        {
          type: 'finish' as const,
          finishReason: { unified: 'stop' as const, raw: undefined },
          usage,
        },
      ],
    }),
  };
}

function promptText(model: MockLanguageModelV4, call: number): string {
  return JSON.stringify(model.doStreamCalls[call]?.prompt);
}

function collect(): { events: AgentEvent[]; onEvent: (event: AgentEvent) => void } {
  const events: AgentEvent[] = [];
  return { events, onEvent: (event) => events.push(event) };
}

describe('ProducerAgent', () => {
  it('gives mix_report the report store, so the report is saved', async () => {
    const reports = new FakeReportStore();
    const model = new MockLanguageModelV4({
      doStream: [toolCalls({ name: 'mix_report', input: { set_name: 'Song' } }), text('Listo.')],
    });
    const agent = new ProducerAgent({
      model,
      gateway: new FakeAbletonGateway(),
      reports,
      newSeed: () => 7,
    });
    await agent.send('revisión técnica');
    expect(reports.saved).toHaveLength(1);
    expect(reports.saved[0]?.setName).toBe('Song');
  });

  it('writes a beat end to end: reads the set, calls tools in order, answers', async () => {
    const gateway = new FakeAbletonGateway();
    const model = new MockLanguageModelV4({
      doStream: [
        toolCalls({ name: 'create_track', input: { name: 'Drums' } }),
        toolCalls({ name: 'write_drum_pattern', input: { track_index: 0, style: 'house' } }),
        text('Listo: beat house de 4 compases en Drums.'),
      ],
    });
    const agent = new ProducerAgent({ model, gateway, newSeed: () => 7 });
    const { events, onEvent } = collect();

    const result = await agent.send('creá un beat de 4 compases', { onEvent });

    expect(result.error).toBeNull();
    expect(gateway.calls[0]).toBe('getSessionInfo');
    expect(promptText(model, 0)).toContain('<current_set>');
    expect(gateway.trackNames).toEqual(['Drums']);
    expect(gateway.clip(0, 0)?.notes.length).toBeGreaterThan(0);

    const toolEnds = events.filter((event) => event.type === 'tool-end');
    expect(toolEnds.map((event) => [event.name, event.outcome.ok, event.mutates])).toEqual([
      ['create_track', true, true],
      ['write_drum_pattern', true, true],
    ]);
    expect(
      events
        .filter((event) => event.type === 'text')
        .map((event) => event.delta)
        .join(''),
    ).toBe('Listo: beat house de 4 compases en Drums.');
    expect(events.some((event) => event.type === 'reasoning')).toBe(true);
    expect(result.messages[0]?.role).toBe('user');
    expect(result.messages[0]?.content).toEqual(
      expect.stringMatching(/<\/current_set>\n\ncreá un beat de 4 compases$/),
    );
    // El historial guarda todos los pasos: cada tool call con su resultado.
    expect(result.messages.map((message) => message.role)).toEqual([
      'user',
      'assistant',
      'tool',
      'assistant',
      'tool',
      'assistant',
    ]);
  });

  it('sends earlier turns to the model compacted, but keeps the full history', async () => {
    const gateway = new FakeAbletonGateway();
    const model = new MockLanguageModelV4({
      doStream: [
        toolCalls({ name: 'create_track', input: { name: 'Drums' } }),
        text('Creé Drums.'),
        text('Ahora 128 BPM.'),
      ],
    });
    const agent = new ProducerAgent({ model, gateway, newSeed: () => 7 });
    await agent.send('creá un track de batería');
    const second = await agent.send('subí a 128');

    const prompt = model.doStreamCalls[2]?.prompt ?? [];
    expect(prompt.map((message) => message.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(JSON.stringify(prompt[1])).toContain('creá un track de batería');
    expect(JSON.stringify(prompt[1])).not.toContain('<current_set>');
    expect(JSON.stringify(prompt[2])).toContain('Creé Drums.');
    expect(JSON.stringify(prompt[3])).toContain('<current_set>');
    expect(second.messages.map((message) => message.role)).toEqual([
      'user',
      'assistant',
      'tool',
      'assistant',
      'user',
      'assistant',
    ]);
  });

  it('repairs tool names that carry leftovers of the model format', async () => {
    const gateway = new FakeAbletonGateway();
    const model = new MockLanguageModelV4({
      doStream: [
        toolCalls({ name: 'func=functions.create_track', input: { name: 'Drums' } }),
        text('Listo.'),
      ],
    });
    const result = await new ProducerAgent({ model, gateway }).send('creá un track');
    expect(result.error).toBeNull();
    expect(gateway.trackNames).toEqual(['Drums']);
  });

  it('returns invalid tool input to the model as a structured error and keeps going', async () => {
    const gateway = new FakeAbletonGateway({ tracks: [{ name: 'Bass' }] });
    const model = new MockLanguageModelV4({
      doStream: [
        toolCalls({ name: 'create_midi_clip', input: { track_index: 0, bars: 'four' } }),
        text('Corregido.'),
      ],
    });
    const { events, onEvent } = collect();

    const result = await new ProducerAgent({ model, gateway }).send('clip', { onEvent });

    const end = events.find((event) => event.type === 'tool-end');
    expect(end?.type === 'tool-end' && end.outcome).toMatchObject({
      ok: false,
      error: { code: 'INVALID_INPUT' },
    });
    expect(promptText(model, 1)).toContain('Invalid arguments for create_midi_clip: bars');
    expect(result.error).toBeNull();
  });

  it('keeps the conversation across turns', async () => {
    const gateway = new FakeAbletonGateway();
    const model = new MockLanguageModelV4({ doStream: [text('Hola'), text('Otra vez')] });
    const agent = new ProducerAgent({ model, gateway });
    await agent.send('hola');
    await agent.send('¿y ahora?');
    expect(promptText(model, 1)).toContain('hola');
    expect(agent.history.filter((message) => message.role === 'user')).toHaveLength(2);
  });

  describe('destructive tools', () => {
    function setup() {
      const wiped: string[] = [];
      const wipe = defineTool({
        name: 'wipe_track',
        description: 'Delete a track',
        inputSchema: z.object({ name: z.string() }),
        destructive: true,
        mutates: true,
        handler: (_ctx, input) => {
          wiped.push(input.name);
          return Promise.resolve({ deleted: input.name });
        },
      });
      const registry = new ToolRegistry([getSessionInfo, wipe]);
      const model = new MockLanguageModelV4({
        doStream: [toolCalls({ name: 'wipe_track', input: { name: 'Vox' } }), text('Hecho.')],
      });
      const agent = new ProducerAgent({ model, gateway: new FakeAbletonGateway(), registry });
      return { agent, model, wiped };
    }

    it('wait for approval and say so in the tool description', async () => {
      const { agent, model, wiped } = setup();
      const { events, onEvent } = collect();

      const result = await agent.send('borrá Vox', { onEvent });

      expect(wiped).toEqual([]);
      expect(result.pendingApprovals).toEqual([
        {
          approvalId: expect.any(String) as string,
          toolCallId: expect.any(String) as string,
          toolName: 'wipe_track',
          input: { name: 'Vox' },
        },
      ]);
      expect(events.some((event) => event.type === 'approval-request')).toBe(true);
      expect(JSON.stringify(model.doStreamCalls[0]?.tools)).toContain(
        'destructive: confirm with the user',
      );
    });

    it('run once approved', async () => {
      const { agent, wiped } = setup();
      const first = await agent.send('borrá Vox');
      const approvalId = first.pendingApprovals[0]?.approvalId ?? '';

      const second = await agent.respondToApprovals([{ approvalId, approved: true }]);

      expect(wiped).toEqual(['Vox']);
      expect(second.error).toBeNull();
    });

    it('wait until every parallel approval is answered, then send all results together', async () => {
      // La app aprueba de a una; Anthropic rechaza un pedido con tool calls sin resultado.
      const wiped: string[] = [];
      const wipe = defineTool({
        name: 'wipe_track',
        description: 'Delete a track',
        inputSchema: z.object({ name: z.string() }),
        destructive: true,
        mutates: true,
        handler: (_ctx, input) => {
          wiped.push(input.name);
          return Promise.resolve({ deleted: input.name });
        },
      });
      const registry = new ToolRegistry([getSessionInfo, wipe]);
      const parallel = new MockLanguageModelV4({
        doStream: [
          toolCalls(
            { name: 'wipe_track', input: { name: 'Vox' } },
            { name: 'wipe_track', input: { name: 'Bass' } },
          ),
          text('Hecho.'),
        ],
      });
      const gateway = new FakeAbletonGateway();
      const first = await new ProducerAgent({ model: parallel, gateway, registry }).send(
        'borrá todo',
      );
      const [a, b] = first.pendingApprovals;

      // Como el escritorio: un agente nuevo por llamada, armado con el historial guardado.
      const partial = await new ProducerAgent({
        model: parallel,
        gateway,
        registry,
        history: first.messages,
      }).respondToApprovals([{ approvalId: a?.approvalId ?? '', approved: true }]);
      expect(parallel.doStreamCalls).toHaveLength(1);
      expect(partial.error).toBeNull();
      expect(partial.pendingApprovals.map((pending) => pending.approvalId)).toEqual([
        b?.approvalId,
      ]);

      const done = await new ProducerAgent({
        model: parallel,
        gateway,
        registry,
        history: partial.messages,
      }).respondToApprovals([{ approvalId: b?.approvalId ?? '', approved: true }]);
      expect(done.error).toBeNull();
      expect(done.pendingApprovals).toEqual([]);
      expect(wiped.sort()).toEqual(['Bass', 'Vox']);
      expect(parallel.doStreamCalls).toHaveLength(2);
      const prompt = promptText(parallel, 1);
      expect(prompt).toContain(a?.toolCallId ?? '?');
      expect(prompt).toContain(b?.toolCallId ?? '?');
    });

    it('does not count approvals already answered earlier in the same request as pending', async () => {
      const wiped: string[] = [];
      const wipe = defineTool({
        name: 'wipe_track',
        description: 'Delete a track',
        inputSchema: z.object({ name: z.string() }),
        destructive: true,
        mutates: true,
        handler: (_ctx, input) => {
          wiped.push(input.name);
          return Promise.resolve({ deleted: input.name });
        },
      });
      const registry = new ToolRegistry([getSessionInfo, wipe]);
      const model = new MockLanguageModelV4({
        doStream: [
          toolCalls({ name: 'wipe_track', input: { name: 'Vox' } }),
          toolCalls({ name: 'wipe_track', input: { name: 'Bass' } }),
          text('Hecho.'),
        ],
      });
      const gateway = new FakeAbletonGateway();
      const first = await new ProducerAgent({ model, gateway, registry }).send('borrá dos');
      const second = await new ProducerAgent({
        model,
        gateway,
        registry,
        history: first.messages,
      }).respondToApprovals([
        { approvalId: first.pendingApprovals[0]?.approvalId ?? '', approved: true },
      ]);
      expect(second.pendingApprovals).toHaveLength(1);
      const third = await new ProducerAgent({
        model,
        gateway,
        registry,
        history: second.messages,
      }).respondToApprovals([
        { approvalId: second.pendingApprovals[0]?.approvalId ?? '', approved: true },
      ]);
      expect(third.error).toBeNull();
      expect(third.pendingApprovals).toEqual([]);
      expect(wiped).toEqual(['Vox', 'Bass']);
      expect(model.doStreamCalls).toHaveLength(3);
    });

    it('do not run when denied', async () => {
      const { agent, wiped } = setup();
      const first = await agent.send('borrá Vox');
      await agent.respondToApprovals([
        { approvalId: first.pendingApprovals[0]?.approvalId ?? '', approved: false, reason: 'no' },
      ]);
      expect(wiped).toEqual([]);
    });

    it('tell the model the user rejected them when no reason is given', async () => {
      const { agent } = setup();
      const first = await agent.send('borrá Vox');
      const second = await agent.respondToApprovals([
        { approvalId: first.pendingApprovals[0]?.approvalId ?? '', approved: false },
      ]);
      expect(JSON.stringify(second.messages)).toContain('The user rejected this action');
    });
  });

  it('an aborted turn is not saved in the history', async () => {
    const model = new MockLanguageModelV4({ doStream: [text('respuesta larga', 50)] });
    const agent = new ProducerAgent({ model, gateway: new FakeAbletonGateway() });
    const controller = new AbortController();
    setTimeout(() => {
      controller.abort();
    }, 20);

    const result = await agent.send('hola', { signal: controller.signal });

    expect(result.aborted).toBe(true);
    expect(agent.history).toEqual([]);
  });

  it('reports provider errors without saving the failed turn', async () => {
    const model = new MockLanguageModelV4({
      doStream: () => Promise.reject(new Error('401: invalid x-api-key')),
    });
    const agent = new ProducerAgent({ model, gateway: new FakeAbletonGateway() });
    const { events, onEvent } = collect();

    const result = await agent.send('hola', { onEvent });

    expect(result.error).toContain('invalid x-api-key');
    expect(events.some((event) => event.type === 'error')).toBe(true);
    expect(agent.history).toEqual([]);
  });

  it('fails fast when Live is not reachable', async () => {
    const gateway = new FakeAbletonGateway();
    gateway.failNext('getSessionInfo', 'CONNECTION', 'cannot reach Ableton');
    const model = new MockLanguageModelV4({ doStream: [text('x')] });
    await expect(new ProducerAgent({ model, gateway }).send('hola')).rejects.toThrow(
      'cannot reach Ableton',
    );
    expect(model.doStreamCalls).toHaveLength(0);
  });

  describe('model roles', () => {
    it('uses the planner for the first step and the executor for the following ones', async () => {
      const planner = new MockLanguageModelV4({
        doStream: [toolCalls({ name: 'create_track', input: { name: 'Drums' } })],
      });
      const executor = new MockLanguageModelV4({ doStream: [text('Listo.')] });
      const main = new MockLanguageModelV4({ doStream: [text('main')] });
      const agent = new ProducerAgent({
        model: main,
        roles: {
          planner: { model: planner, providerOptions: {}, promptCaching: false },
          executor: { model: executor, providerOptions: {}, promptCaching: false },
        },
        gateway: new FakeAbletonGateway(),
      });

      const result = await agent.send('creá un track');

      expect(result.error).toBeNull();
      expect(planner.doStreamCalls).toHaveLength(1);
      expect(executor.doStreamCalls).toHaveLength(1);
      expect(main.doStreamCalls).toHaveLength(0);
    });

    it('falls back to the main model for a role that is not configured', async () => {
      const planner = new MockLanguageModelV4({
        doStream: [toolCalls({ name: 'create_track', input: { name: 'Drums' } })],
      });
      const main = new MockLanguageModelV4({ doStream: [text('Listo.')] });
      const agent = new ProducerAgent({
        model: main,
        roles: { planner: { model: planner, providerOptions: {}, promptCaching: false } },
        gateway: new FakeAbletonGateway(),
      });
      await agent.send('creá un track');
      expect(planner.doStreamCalls).toHaveLength(1);
      expect(main.doStreamCalls).toHaveLength(1);
    });

    it('without roles every step uses the main model and no cache options are sent', async () => {
      const main = new MockLanguageModelV4({
        doStream: [toolCalls({ name: 'create_track', input: { name: 'Drums' } }), text('Listo.')],
      });
      const agent = new ProducerAgent({ model: main, gateway: new FakeAbletonGateway() });
      const result = await agent.send('creá un track');
      expect(result.error).toBeNull();
      expect(main.doStreamCalls).toHaveLength(2);
      expect(JSON.stringify(main.doStreamCalls[0]?.prompt)).not.toContain('cacheControl');
      expect(JSON.stringify(main.doStreamCalls[0]?.tools)).not.toContain('cacheControl');
    });
  });

  describe('prompt caching', () => {
    const cache = { anthropic: { cacheControl: { type: 'ephemeral' } } };

    it('marks the system prompt and the tool list as cacheable when enabled', async () => {
      const main = new MockLanguageModelV4({ doStream: [text('ok')] });
      const agent = new ProducerAgent({
        model: main,
        promptCaching: true,
        gateway: new FakeAbletonGateway(),
      });
      await agent.send('hola');
      const call = main.doStreamCalls[0];
      const system = call?.prompt.find((message) => message.role === 'system');
      expect(system?.providerOptions).toEqual(cache);
      const tools = (call?.tools ?? []) as { providerOptions?: unknown }[];
      expect(tools.length).toBeGreaterThan(1);
      expect(tools.at(-1)?.providerOptions).toEqual(cache);
      expect(tools.slice(0, -1).some((entry) => entry.providerOptions !== undefined)).toBe(false);
    });

    it('sends no cache options when disabled', async () => {
      const main = new MockLanguageModelV4({ doStream: [text('ok')] });
      const agent = new ProducerAgent({ model: main, gateway: new FakeAbletonGateway() });
      await agent.send('hola');
      const call = main.doStreamCalls[0];
      expect(call?.prompt.find((message) => message.role === 'system')?.providerOptions).toBe(
        undefined,
      );
      expect(
        ((call?.tools ?? []) as { providerOptions?: unknown }[]).some(
          (entry) => entry.providerOptions !== undefined,
        ),
      ).toBe(false);
    });
  });
});

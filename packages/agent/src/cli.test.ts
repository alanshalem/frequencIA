import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FakeAbletonGateway } from '@frequencia/core/testing';
import type { ModelSelection, ResolvedModel } from '@frequencia/llm';
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { runAgentCli, type AgentCliDeps } from './cli.js';

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};

function step(chunks: object[], finish: 'tool-calls' | 'stop') {
  return {
    stream: simulateReadableStream({
      chunks: [
        { type: 'stream-start', warnings: [] },
        ...chunks,
        { type: 'finish', finishReason: { unified: finish, raw: undefined }, usage },
      ] as never[],
    }),
  };
}

let dataDir: string;

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'frequencia-agent-cli-'));
});

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

function harness(overrides: Partial<AgentCliDeps> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const gateway = new FakeAbletonGateway();
  const selections: ModelSelection[] = [];
  const model = new MockLanguageModelV4({
    doStream: [
      step(
        [
          {
            type: 'tool-call',
            toolCallId: 'c1',
            toolName: 'create_track',
            input: JSON.stringify({ name: 'Drums' }),
          },
        ],
        'tool-calls',
      ),
      step(
        [
          { type: 'text-start', id: 't' },
          { type: 'text-delta', id: 't', delta: 'Creé Drums.' },
          { type: 'text-end', id: 't' },
        ],
        'stop',
      ),
    ],
  });
  const deps: AgentCliDeps = {
    io: {
      write: (text) => out.push(text),
      err: (line) => err.push(line),
      ask: null,
      onInterrupt: () => undefined,
      color: false,
    },
    env: {},
    dataDir,
    createGateway: () => Promise.resolve(gateway),
    createModel: (selection): ResolvedModel => {
      selections.push(selection);
      return {
        model,
        providerOptions: {},
        entry: undefined,
        compactTools: false,
        promptCaching: false,
      };
    },
    listOllamaModels: () => Promise.resolve(['gpt-oss:20b']),
    ...overrides,
  };
  return { deps, out, err, gateway, selections, output: () => out.join('') };
}

describe('runAgentCli', () => {
  it('runs a one-shot request with Ollama gpt-oss:20b by default and saves the conversation', async () => {
    const h = harness();
    const code = await runAgentCli(['creá', 'un', 'track', '--effort', 'low'], h.deps);

    expect(code).toBe(0);
    expect(h.selections[0]).toMatchObject({
      provider: 'ollama',
      modelId: 'gpt-oss:20b',
      reasoningEffort: 'low',
    });
    expect(h.gateway.trackNames).toEqual(['Drums']);
    expect(h.output()).toMatch(/→ create_track \{"name":"Drums"\} ✓ \d+ ms/);
    expect(h.output()).toContain('Creé Drums.');
    expect(await readdir(join(dataDir, 'conversations'))).toHaveLength(1);
    expect(h.err.join('\n')).toMatch(/pnpm agent --conversation \d{8}-\d{6}-[0-9a-f]{4}/);
  });

  it('explains how to install a missing Ollama model', async () => {
    const h = harness({ listOllamaModels: () => Promise.resolve(['qwen3:4b']) });
    expect(await runAgentCli(['hola'], h.deps)).toBe(2);
    expect(h.err.join('\n')).toContain('ollama pull gpt-oss:20b');
  });

  it('asks for the API key of cloud providers without printing anything secret', async () => {
    const h = harness();
    expect(await runAgentCli(['hola', '--provider', 'anthropic'], h.deps)).toBe(2);
    expect(h.err.join('\n')).toContain('ANTHROPIC_API_KEY');
  });

  it('uses the first catalog model of a cloud provider when the key is set', async () => {
    const h = harness({ env: { ANTHROPIC_API_KEY: 'sk-test' } });
    await runAgentCli(['hola', '--provider', 'anthropic'], h.deps);
    expect(h.selections[0]?.modelId).toBe('claude-opus-5-5');
  });

  it.each([
    [['--provider', 'acme'], 'Provider desconocido'],
    [['--effort', 'extreme'], 'Esfuerzo inválido'],
    [['--ctx', '0'], '--ctx inválido'],
  ])('rejects bad options %j', async (argv, message) => {
    const h = harness();
    expect(await runAgentCli(argv, h.deps)).toBe(2);
    expect(h.err.join('\n')).toContain(message);
  });

  it('creates one model per role flag and documents the flags in --help', async () => {
    const h = harness({ env: { ANTHROPIC_API_KEY: 'sk-test' } });
    const code = await runAgentCli(
      ['hola', '--planner', 'anthropic/claude-opus-5-5@medium', '--executor', 'ollama/gpt-oss:20b'],
      h.deps,
    );
    expect(code).toBe(0);
    expect(h.selections).toHaveLength(3);
    expect(h.selections[1]).toMatchObject({
      provider: 'anthropic',
      modelId: 'claude-opus-5-5',
      reasoningEffort: 'medium',
    });
    expect(h.selections[2]).toMatchObject({
      provider: 'ollama',
      modelId: 'gpt-oss:20b',
      reasoningEffort: undefined,
    });

    const help = harness();
    expect(await runAgentCli(['--help'], help.deps)).toBe(0);
    expect(help.output()).toContain('--planner');
    expect(help.output()).toContain('--executor');
    expect(help.output()).toContain('--compactor');
  });

  it('without role flags creates only the main model', async () => {
    const h = harness();
    await runAgentCli(['hola'], h.deps);
    expect(h.selections).toHaveLength(1);
  });

  it.each([
    [['--planner', 'gpt-oss'], 'proveedor/modelo'],
    [['--executor', 'acme/x'], 'Provider desconocido'],
    [['--planner', 'anthropic/x@extreme'], 'Esfuerzo inválido'],
    [['--planner', 'anthropic/claude-opus-5-5'], 'ANTHROPIC_API_KEY'],
  ])('rejects bad role flags %j', async (argv, message) => {
    const h = harness();
    expect(await runAgentCli(['hola', ...argv], h.deps)).toBe(2);
    expect(h.err.join('\n')).toContain(message);
    expect(h.selections).toHaveLength(0);
  });

  it('needs a prompt when there is no interactive terminal', async () => {
    const h = harness();
    await expect(runAgentCli([], h.deps)).rejects.toThrow(/terminal interactiva/);
  });
});

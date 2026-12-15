import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FileConversationStore } from '@frequencia/agent';
import { FakeLiveServer, HELLO_RESULT, ok } from '@frequencia/ableton-bridge/testing';
import { FakeAbletonGateway } from '@frequencia/core/testing';
import type { ModelRole, ResolvedModel } from '@frequencia/llm';
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_SETTINGS, type ChatEventMessage, type LiveStatus } from '../../shared/ipc';
import { ChatService, ConversationBusyError } from './chat';
import { detectLibrary, normalizeLibraryChoice } from './library';
import { LiveService } from './live';
import { mcpSetup } from './mcp';
import { listModels, MissingApiKeyError, resolveModel, resolveRoles, testModel } from './models';

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};

function step(chunks: object[], finish: 'tool-calls' | 'stop', delayMs?: number) {
  return {
    stream: simulateReadableStream({
      ...(delayMs === undefined ? {} : { chunkDelayInMs: delayMs }),
      chunks: [
        { type: 'stream-start', warnings: [] },
        ...chunks,
        { type: 'finish', finishReason: { unified: finish, raw: undefined }, usage },
      ] as never[],
    }),
  };
}

const toolCall = (id: string, name: string, input: object) => ({
  type: 'tool-call',
  toolCallId: id,
  toolName: name,
  input: JSON.stringify(input),
});

const text = (content: string) => [
  { type: 'text-start', id: 't' },
  { type: 'text-delta', id: 't', delta: content },
  { type: 'text-end', id: 't' },
];

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'frequencia-desktop-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function until(predicate: () => boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const check = (): void => {
      if (predicate()) resolve();
      else if (Date.now() - started > 5000) reject(new Error('timeout'));
      else setTimeout(check, 5);
    };
    check();
  });
}

describe('ChatService', () => {
  function setup(
    steps: ReturnType<typeof step>[],
    planFirst = false,
    roles?: Partial<Record<ModelRole, ResolvedModel>>,
  ) {
    const gateway = new FakeAbletonGateway();
    const messages: ChatEventMessage[] = [];
    let changes = 0;
    const model = new MockLanguageModelV4({ doStream: steps });
    const store = new FileConversationStore(join(dir, 'conversations'));
    const chat = new ChatService({
      store,
      prompt: 'PROMPT',
      gateway: () => Promise.resolve(gateway),
      model: () => ({
        model,
        providerOptions: {},
        entry: undefined,
        compactTools: false,
        promptCaching: false,
      }),
      ...(roles === undefined ? {} : { roles: () => roles }),
      planFirst: () => planFirst,
      emit: (message) => messages.push(message),
      onSetChanged: () => {
        changes += 1;
      },
    });
    const ended = () => messages.some((m) => m.event.type === 'turn-end');
    return { chat, gateway, messages, model, ended, changes: () => changes };
  }

  it('streams a turn, refreshes the set after changes and persists the conversation', async () => {
    const h = setup([
      step([toolCall('c1', 'create_track', { name: 'Drums' })], 'tool-calls'),
      step(text('Creé Drums.'), 'stop'),
    ]);
    const { id } = h.chat.create();

    await h.chat.send(id, 'creá un track');
    await until(h.ended);

    const types = h.messages.map((m) => m.event.type);
    expect(types[0]).toBe('turn-start');
    expect(types).toContain('tool-start');
    expect(types.at(-1)).toBe('turn-end');
    expect(h.changes()).toBe(1);
    expect(h.gateway.trackNames).toEqual(['Drums']);

    const reopened = await h.chat.open(id);
    expect(reopened.transcript.map((item) => item.kind)).toEqual(['user', 'tool', 'assistant']);
    expect(reopened.transcript[0]).toMatchObject({ text: 'creá un track' });
    expect(await h.chat.list()).toHaveLength(1);
  });

  it('runs the planner role for the first step and the main model for the rest', async () => {
    const planner = new MockLanguageModelV4({
      doStream: [step([toolCall('c1', 'create_track', { name: 'Drums' })], 'tool-calls')],
    });
    const h = setup([step(text('Listo.'), 'stop')], false, {
      planner: {
        model: planner,
        providerOptions: {},
        entry: undefined,
        compactTools: false,
        promptCaching: false,
      },
    });
    const { id } = h.chat.create();
    await h.chat.send(id, 'creá un track');
    await until(h.ended);
    expect(planner.doStreamCalls).toHaveLength(1);
    expect(h.model.doStreamCalls).toHaveLength(1);
    expect(h.gateway.trackNames).toEqual(['Drums']);
  });

  it('sends plan-first turns when the toggle is on', async () => {
    const h = setup([step(text('1. Crear Drums'), 'stop')], true);
    const { id } = h.chat.create();
    await h.chat.send(id, 'armá un tema');
    await until(h.ended);
    expect(JSON.stringify(h.model.doStreamCalls[0]?.prompt)).toContain('plan_first');
  });

  it('runs one turn at a time per conversation and can stop it', async () => {
    const h = setup([step(text('largo'), 'stop', 100)]);
    const { id } = h.chat.create();
    await h.chat.send(id, 'hola');
    await expect(h.chat.send(id, 'otra')).rejects.toBeInstanceOf(ConversationBusyError);
    h.chat.stop(id);
    await until(h.ended);
    expect(h.messages.at(-1)?.event).toMatchObject({ type: 'turn-end', aborted: true });
  });

  it('reports a Live failure as an error event and ends the turn', async () => {
    const h = setup([step(text('x'), 'stop')]);
    h.gateway.failNext('getSessionInfo', 'CONNECTION', 'cannot reach Ableton');
    const { id } = h.chat.create();
    await h.chat.send(id, 'hola');
    await until(h.ended);
    expect(h.messages.map((m) => m.event)).toContainEqual({
      type: 'error',
      message: 'cannot reach Ableton',
    });
  });
});

describe('LiveService', () => {
  it('reports connection, Live version and set, and recovers when Live comes back', async () => {
    const server = await FakeLiveServer.start((request, reply) => {
      if (request.cmd === 'hello') reply(ok(request, HELLO_RESULT));
      else
        reply(
          ok(request, {
            tempo: 124,
            time_signature: { numerator: 4, denominator: 4 },
            is_playing: false,
            tracks: [],
            return_tracks: [],
            scenes: [],
            selected_track: null,
          }),
        );
    });
    const statuses: LiveStatus[] = [];
    const live = new LiveService({
      userLibrary: () => null,
      emit: (status) => statuses.push(status),
      connection: { port: server.port },
    });
    try {
      const status = await live.refresh();
      expect(status).toMatchObject({
        connected: true,
        hello: { liveVersion: '12.2.5', scriptVersion: '0.1.0' },
        session: { tempo: 124 },
      });
      await server.close();
      expect((await live.refresh()).connected).toBe(false);
      expect(statuses).toHaveLength(2);
    } finally {
      live.stop();
      await server.close().catch(() => undefined);
    }
  });
});

describe('models', () => {
  it('lists catalog models for cloud providers', async () => {
    const list = await listModels('anthropic', DEFAULT_SETTINGS);
    expect(list.models.map((m) => m.modelId)).toContain('claude-haiku-5-5');
    expect(list.error).toBeNull();
  });

  it('lists installed Ollama models and explains when Ollama is down', async () => {
    const up = await listModels('ollama', DEFAULT_SETTINGS, () =>
      Promise.resolve(['gpt-oss:20b', 'qwen3:4b']),
    );
    expect(up.models.map((m) => [m.modelId, m.reasoning.length])).toEqual([
      ['gpt-oss:20b', 3],
      ['qwen3:4b', 1],
    ]);
    const down = await listModels('ollama', DEFAULT_SETTINGS, () =>
      Promise.reject(new Error('refused')),
    );
    expect(down.error).toContain('Ollama no está corriendo');
  });

  it('asks for the API key of a cloud provider before creating the model', () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      provider: 'anthropic' as const,
      modelId: 'claude-haiku-5-5',
    };
    expect(() => resolveModel(settings, () => undefined)).toThrow(MissingApiKeyError);
    expect(resolveModel(settings, () => 'sk-test').entry?.label).toBe('Claude Haiku 5.5');
  });

  it('resolves no role models when none is configured, and asks for the key of a role provider', () => {
    expect(resolveRoles(DEFAULT_SETTINGS, () => undefined)).toEqual({});
    const settings = {
      ...DEFAULT_SETTINGS,
      roles: {
        ...DEFAULT_SETTINGS.roles,
        planner: {
          provider: 'anthropic' as const,
          modelId: 'claude-opus-5-5',
          effort: 'medium' as const,
        },
      },
    };
    expect(() => resolveRoles(settings, () => undefined)).toThrow(MissingApiKeyError);
    const resolved = resolveRoles(settings, () => 'sk-test');
    expect(Object.keys(resolved)).toEqual(['planner']);
    expect(resolved.planner?.promptCaching).toBe(true);
  });

  it('"Probar" passes only when the model actually calls the tool', async () => {
    const calls = new MockLanguageModelV4({
      doStream: [step([toolCall('p', 'ping', {})], 'tool-calls'), step(text('ok'), 'stop')],
      doGenerate: undefined,
    });
    const generating = (callsTool: boolean) =>
      new MockLanguageModelV4({
        doGenerate: callsTool
          ? [
              {
                content: [{ type: 'tool-call', toolCallId: 'p', toolName: 'ping', input: '{}' }],
                finishReason: { unified: 'tool-calls', raw: undefined },
                usage,
                warnings: [],
              },
              {
                content: [{ type: 'text', text: 'ok' }],
                finishReason: { unified: 'stop', raw: undefined },
                usage,
                warnings: [],
              },
            ]
          : [
              {
                content: [{ type: 'text', text: 'no puedo' }],
                finishReason: { unified: 'stop', raw: undefined },
                usage,
                warnings: [],
              },
            ],
      });
    expect(calls).toBeDefined();
    expect(
      await testModel({
        model: generating(true),
        providerOptions: {},
        entry: undefined,
        compactTools: false,
        promptCaching: false,
      }),
    ).toMatchObject({
      ok: true,
    });
    expect(
      await testModel({
        model: generating(false),
        providerOptions: {},
        entry: undefined,
        compactTools: false,
        promptCaching: false,
      }),
    ).toMatchObject({
      ok: false,
    });
  });
});

describe('library', () => {
  it('prefers the User Library configured in Live and reports whether the script is installed', async () => {
    const appData = join(dir, 'AppData');
    const prefs = join(appData, 'Ableton', 'Live 12.4.1', 'Preferences');
    const library = join(dir, 'Docs', 'User Library');
    mkdirSync(prefs, { recursive: true });
    mkdirSync(join(library, 'Remote Scripts', 'FrequencIA'), { recursive: true });
    writeFileSync(
      join(prefs, 'Library.cfg'),
      `<UserLibrary><LibraryProject Id="0"><ProjectName Value="User Library" /><ProjectPath Value="${join(dir, 'Docs').replaceAll('\\', '/')}" /></LibraryProject></UserLibrary>`,
    );
    const detection = await detectLibrary({ platform: 'win32', home: join(dir, 'home'), appData });
    expect(detection).toMatchObject({
      configuredInLive: true,
      liveVersion: '12.4.1',
      scriptInstalled: false,
    });
    expect(detection.userLibrary?.replaceAll('\\', '/')).toBe(library.replaceAll('\\', '/'));

    writeFileSync(join(library, 'Remote Scripts', 'FrequencIA', '__init__.py'), '');
    expect(
      (await detectLibrary({ platform: 'win32', home: join(dir, 'home'), appData }))
        .scriptInstalled,
    ).toBe(true);
  });

  it('reports a Live without User Library', async () => {
    const detection = await detectLibrary({
      platform: 'win32',
      home: join(dir, 'home'),
      appData: join(dir, 'none'),
    });
    expect(detection).toEqual({
      userLibrary: null,
      configuredInLive: false,
      liveVersion: null,
      scriptInstalled: false,
    });
  });

  it('accepts the folder that contains the User Library', () => {
    const parent = join(dir, 'Ableton');
    mkdirSync(join(parent, 'User Library'), { recursive: true });
    expect(normalizeLibraryChoice(parent)).toBe(join(parent, 'User Library'));
    expect(normalizeLibraryChoice(join(parent, 'User Library'))).toBe(join(parent, 'User Library'));
  });
});

describe('mcpSetup', () => {
  it('launches the app executable as Node with the MCP bundle, quoting paths with spaces', () => {
    const exe = String.raw`C:\Program Files\frequencIA\frequencIA.exe`;
    const script = String.raw`C:\app\mcp.js`;
    const setup = mcpSetup(exe, script);
    expect(setup.claudeCode).toBe(
      `claude mcp add frequencia --scope user -e ELECTRON_RUN_AS_NODE=1 -- "${exe}" ${script}`,
    );
    expect(JSON.parse(setup.json)).toEqual({
      mcpServers: {
        frequencia: {
          command: exe,
          args: [script],
          env: { ELECTRON_RUN_AS_NODE: '1' },
        },
      },
    });
  });
});

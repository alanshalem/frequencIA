import {
  buildMcpInstructions,
  createProducerRegistry,
  defineTool,
  loadMcpPrompt,
  loadProducerPrompt,
  ToolRegistry,
} from '@frequencia/core';
import { FakeAbletonGateway, FakeAudioAnalyzer, sampleAnalysis } from '@frequencia/core/testing';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { createMcpServer } from './server.js';

let close: (() => Promise<void>) | null = null;

afterEach(async () => {
  await close?.();
  close = null;
});

async function connect(registry = createProducerRegistry(), audio?: FakeAudioAnalyzer) {
  const gateway = new FakeAbletonGateway({ tracks: [{ name: 'Drums' }] });
  const server = createMcpServer({
    registry,
    context: { gateway, newSeed: () => 7, ...(audio === undefined ? {} : { audio }) },
    instructions: buildMcpInstructions(loadMcpPrompt(), loadProducerPrompt()),
    version: '1.2.3',
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(clientTransport);
  close = async () => {
    await client.close();
    await server.close();
  };
  return { client, gateway };
}

function text(result: { content?: unknown }): string {
  const [block] = result.content as { type: string; text: string }[];
  return block?.text ?? '';
}

describe('frequencIA MCP server', () => {
  it('exposes the same tools as the app agent, with behavior hints', async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(
      createProducerRegistry()
        .list()
        .map((tool) => tool.name),
    );
    const byName = new Map(tools.map((tool) => [tool.name, tool]));
    expect(byName.get('get_session_info')?.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
    });
    expect(byName.get('write_drum_pattern')?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
    });
    expect(byName.get('write_drum_pattern')?.inputSchema).toMatchObject({
      type: 'object',
      required: expect.arrayContaining(['track_index', 'style']) as unknown,
    });
  });

  it('sends the producer instructions and its version', async () => {
    const { client } = await connect();
    expect(client.getServerVersion()).toMatchObject({ name: 'frequencia', version: '1.2.3' });
    expect(client.getInstructions()).toContain('Call `get_session_info` before changing the set');
  });

  it('runs tools against the gateway and returns their output as JSON', async () => {
    const { client, gateway } = await connect();
    const result = await client.callTool({
      name: 'write_drum_pattern',
      arguments: { track_index: 0, style: 'house', bars: 2 },
    });
    expect(result.isError).toBeFalsy();
    expect(JSON.parse(text(result))).toMatchObject({ seed: 7, bars: 2, style: 'house' });
    expect(gateway.clip(0, 0)?.notes.length).toBeGreaterThan(0);
  });

  it('reports tool errors as isError results the model can fix', async () => {
    const { client } = await connect();
    const missing = await client.callTool({
      name: 'get_clip',
      arguments: { track_index: 5, scene_index: 0 },
    });
    expect(missing.isError).toBe(true);
    expect(text(missing)).toMatch(/^NOT_FOUND: /);
    const invalid = await client.callTool({ name: 'set_tempo', arguments: { tempo: 5 } });
    expect(invalid.isError).toBe(true);
    expect(text(invalid)).toContain('tempo');
  });

  it('exposes analyze_mix and runs it through the audio port', async () => {
    const audio = new FakeAudioAnalyzer(sampleAnalysis());
    const { client } = await connect(createProducerRegistry(), audio);
    const { tools } = await client.listTools();
    expect(tools.find((tool) => tool.name === 'analyze_mix')?.annotations).toMatchObject({
      readOnlyHint: true,
    });
    const result = await client.callTool({
      name: 'analyze_mix',
      arguments: { file_path: 'C:/Exports/mix.wav', target_lufs: -14 },
    });
    expect(result.isError).toBeFalsy();
    expect(JSON.parse(text(result))).toMatchObject({ metrics: { bpm: 124 }, warnings: [] });
    expect(audio.requests).toEqual([{ filePath: 'C:/Exports/mix.wav', targetLufs: -14 }]);
  });

  it('reports analyze_mix without an analyzer as a tool error', async () => {
    const { client } = await connect();
    const result = await client.callTool({
      name: 'analyze_mix',
      arguments: { file_path: 'C:/Exports/mix.wav' },
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/^AUDIO_ANALYSIS_UNAVAILABLE: /);
  });

  it('asks the client to confirm destructive tools', async () => {
    const destructive = defineTool({
      name: 'delete_everything',
      description: 'Delete every track.',
      inputSchema: z.object({}),
      destructive: true,
      mutates: true,
      handler: () => Promise.resolve({ deleted: true }),
    });
    const { client } = await connect(new ToolRegistry([destructive]));
    const [tool] = (await client.listTools()).tools;
    expect(tool?.description).toContain('confirm with the user before calling it');
    expect(tool?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
  });
});

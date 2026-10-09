import { resolve } from 'node:path';

import {
  type PythonFakeLive,
  startPythonFakeLive,
} from '@frequencia/ableton-bridge/testing/python-fake-live';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../../..');
const TOKEN = 'mcp-interop-token-0123456789';

let fakeLive: PythonFakeLive;

beforeAll(async () => {
  fakeLive = await startPythonFakeLive(TOKEN);
});

afterAll(() => {
  fakeLive.stop();
});

function text(result: { content?: unknown }): string {
  const [block] = result.content as { type: string; text: string }[];
  return block?.text ?? '';
}

describe('MCP server over stdio ↔ Python Remote Script (fake LOM)', () => {
  it('lets an MCP client build a track with an instrument and a beat, then undo it', async () => {
    // Igual que lo arranca un cliente MCP (Claude Code): un proceso hijo hablando por stdio.
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [
        '--import',
        'tsx',
        'packages/mcp-server/src/bin.ts',
        '--port',
        String(fakeLive.port),
        '--token',
        TOKEN,
      ],
      cwd: ROOT,
      stderr: 'inherit',
    });
    const client = new Client({ name: 'interop', version: '1.0.0' });
    await client.connect(transport);
    try {
      const call = async (name: string, args: Record<string, unknown>) => {
        const result = await client.callTool({ name, arguments: args });
        if (result.isError === true) throw new Error(`${name}: ${text(result)}`);
        return JSON.parse(text(result)) as Record<string, unknown>;
      };
      const before = await call('get_session_info', {});
      const { track_index } = await call('create_midi_track', { name: 'Drums' });
      await call('load_instrument', { track_index, name: '909 Core Kit' });
      const beat = await call('write_drum_pattern', { track_index, style: 'house', bars: 2 });
      expect(beat.notes_added).toBeGreaterThan(0);
      for (let i = 0; i < 3; i += 1) await call('undo', {});
      expect(await call('get_session_info', {})).toEqual(before);
    } finally {
      await client.close();
    }
  });
});

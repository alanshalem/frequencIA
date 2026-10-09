import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ModelMessage } from 'ai';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FileConversationStore } from './conversation-store.js';

let dir: string;
let store: FileConversationStore;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'frequencia-conv-'));
  store = new FileConversationStore(join(dir, 'conversations'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const messages: ModelMessage[] = [
  {
    role: 'user',
    content: 'creá un beat de 4 compases con un groove house bien clásico y un bajo',
  },
  { role: 'assistant', content: 'Listo.' },
];

describe('FileConversationStore', () => {
  it('round-trips messages', async () => {
    await store.save('abc', messages);
    await expect(store.load('abc')).resolves.toEqual(messages);
  });

  it('returns an empty history for unknown conversations', async () => {
    await expect(store.load('nope')).resolves.toEqual([]);
  });

  it('lists conversations, newest first, titled by the first user message', async () => {
    await store.save('first', [{ role: 'user', content: 'hola' }]);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await store.save('second', messages);
    const list = await store.list();
    expect(list.map((item) => item.id)).toEqual(['second', 'first']);
    expect(list[0]?.title).toHaveLength(60);
    expect(list[0]?.title.endsWith('…')).toBe(true);
  });

  it('skips files that are not conversations', async () => {
    await store.save('ok', messages);
    await writeFile(join(dir, 'conversations', 'junk.json'), '{"x":1}');
    await expect(store.list()).resolves.toHaveLength(1);
  });

  it.each(['../evil', 'a/b', '', 'x'.repeat(65)])('rejects unsafe id %j', async (id) => {
    await expect(store.save(id, messages)).rejects.toThrow(/invalid conversation id/);
  });
});

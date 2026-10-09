import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { requestFromUserTurn } from '@frequencia/core';
import type { ModelMessage } from 'ai';
import { z } from 'zod';

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const TITLE_LENGTH = 60;

const fileSchema = z.object({
  id: z.string(),
  title: z.string(),
  updatedAt: z.string(),
  messages: z.array(z.unknown()),
});

export interface ConversationSummary {
  id: string;
  title: string;
  updatedAt: string;
}

/** Historial por conversación, un JSON por archivo. Todo queda en la máquina del usuario. */
export class FileConversationStore {
  readonly #dir: string;

  constructor(dir: string) {
    this.#dir = dir;
  }

  async load(id: string): Promise<ModelMessage[]> {
    try {
      const data = fileSchema.parse(JSON.parse(await readFile(this.#path(id), 'utf8')));
      return data.messages as ModelMessage[];
    } catch (error) {
      if (isNotFound(error)) return [];
      throw error;
    }
  }

  async save(id: string, messages: ModelMessage[]): Promise<void> {
    await mkdir(this.#dir, { recursive: true });
    const data = {
      id,
      title: titleOf(messages),
      updatedAt: new Date().toISOString(),
      messages,
    };
    // Escritura atómica: un corte a mitad de camino no deja el JSON roto.
    const temp = `${this.#path(id)}.tmp`;
    await writeFile(temp, JSON.stringify(data), 'utf8');
    await rename(temp, this.#path(id));
  }

  async list(): Promise<ConversationSummary[]> {
    let files: string[];
    try {
      files = await readdir(this.#dir);
    } catch (error) {
      if (isNotFound(error)) return [];
      throw error;
    }
    const summaries: ConversationSummary[] = [];
    for (const file of files.filter((name) => name.endsWith('.json'))) {
      const data = fileSchema.safeParse(JSON.parse(await readFile(join(this.#dir, file), 'utf8')));
      if (data.success) {
        summaries.push({
          id: data.data.id,
          title: data.data.title,
          updatedAt: data.data.updatedAt,
        });
      }
    }
    return summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  #path(id: string): string {
    if (!ID.test(id)) throw new Error(`invalid conversation id: ${id}`);
    return join(this.#dir, `${id}.json`);
  }
}

function titleOf(messages: ModelMessage[]): string {
  const first = messages.find((message) => message.role === 'user');
  const text =
    typeof first?.content === 'string' ? requestFromUserTurn(first.content) : 'Conversación';
  return text.length > TITLE_LENGTH ? `${text.slice(0, TITLE_LENGTH - 1)}…` : text;
}

function isNotFound(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

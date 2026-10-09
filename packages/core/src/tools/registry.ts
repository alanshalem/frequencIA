import type { Tool } from './tool.js';

/** Registry único de tools: lo consumen el adaptador del AI SDK y el del servidor MCP. */
export class ToolRegistry {
  readonly #tools = new Map<string, Tool>();

  constructor(tools: readonly Tool[]) {
    for (const tool of tools) {
      if (this.#tools.has(tool.name)) throw new Error(`duplicate tool name: ${tool.name}`);
      this.#tools.set(tool.name, tool);
    }
  }

  list(): Tool[] {
    return [...this.#tools.values()];
  }

  get(name: string): Tool | undefined {
    return this.#tools.get(name);
  }
}

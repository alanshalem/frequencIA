import { z } from 'zod';

import { GatewayError, type AbletonGateway } from '../domain/ports.js';
import type { AudioAnalyzer } from '../domain/audio.js';
import type { ProbeSession } from '../domain/probe.js';
import type { ReportStore } from '../domain/report-store.js';
import type { SampleRepository } from '../domain/samples/samples.js';

export interface ToolContext {
  gateway: AbletonGateway;
  /** Seed para lo aleatorio cuando el modelo no pide una (inyectable en tests). */
  newSeed: () => number;
  /** Librería de samples del usuario; sin ella, las tools de samples lo explican. */
  samples?: SampleRepository;
  /** Analizador de audio (CLI de Python); sin él, analyze_mix explica que no está. */
  audio?: AudioAnalyzer;
  /** Escucha las sondas de Max for Live; sin ella, probe_chain explica que no está. */
  probe?: ProbeSession;
  /** Donde se guardan los informes de mix_report; sin store se informa pero no se guarda. */
  reports?: ReportStore;
  /** Espera (balance_mix escucha unos segundos); los tests la reemplazan. */
  sleep?: (ms: number) => Promise<void>;
}

/** Cómo se define una tool, una sola vez, en `core` (la consumen el agente y el servidor MCP). */
export interface ToolDefinition<Schema extends z.ZodType, Output> {
  /** snake_case, estable. */
  name: string;
  /** Corta y orientada al LLM. */
  description: string;
  inputSchema: Schema;
  /** Requiere confirmación del usuario antes de ejecutarse. */
  destructive: boolean;
  /** Modifica el set (para refrescar el estado y para las anotaciones MCP). */
  mutates: boolean;
  handler: (ctx: ToolContext, input: z.output<Schema>) => Promise<Output>;
}

export type ToolOutcome =
  { ok: true; output: unknown } | { ok: false; error: { code: string; message: string } };

/** Tool registrada: con los tipos borrados, lista para que la consuman los adaptadores. */
export interface Tool {
  name: string;
  description: string;
  inputSchema: z.ZodType;
  destructive: boolean;
  mutates: boolean;
  /** Valida el input y ejecuta. Nunca lanza: los errores vuelven como outcome para el modelo. */
  execute: (ctx: ToolContext, rawInput: unknown) => Promise<ToolOutcome>;
}

const TOOL_NAME = /^[a-z][a-z0-9_]*$/;

export function defineTool<Schema extends z.ZodType, Output>(
  definition: ToolDefinition<Schema, Output>,
): Tool {
  if (!TOOL_NAME.test(definition.name)) {
    throw new Error(`tool name must be snake_case: ${definition.name}`);
  }
  return {
    name: definition.name,
    description: definition.description,
    inputSchema: definition.inputSchema,
    destructive: definition.destructive,
    mutates: definition.mutates,
    execute: async (ctx, rawInput) => {
      const parsed = definition.inputSchema.safeParse(rawInput ?? {});
      if (!parsed.success) {
        return failure('INVALID_INPUT', invalidInputMessage(definition.name, parsed.error));
      }
      try {
        return { ok: true, output: await definition.handler(ctx, parsed.data) };
      } catch (error) {
        if (error instanceof GatewayError) return failure(error.code, error.message);
        if (error instanceof ToolFailure) return failure(error.code, error.message);
        if (error instanceof ToolInputError) return failure('INVALID_INPUT', error.message);
        return failure('INTERNAL', error instanceof Error ? error.message : String(error));
      }
    },
  };
}

/** Error de input detectado dentro del handler (por ejemplo, un valor que depende del set). */
export class ToolInputError extends Error {}

/** Fallo con código propio (el del analizador de audio, por ejemplo). */
export class ToolFailure extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'ToolFailure';
    this.code = code;
  }
}

function failure(code: string, message: string): ToolOutcome {
  return { ok: false, error: { code, message } };
}

/**
 * Mensaje pensado para que el modelo corrija y reintente (clave para modelos locales chicos):
 * "Invalid arguments for X: notes.0.pitch: Too big... Fix the arguments and call X again."
 */
function invalidInputMessage(toolName: string, error: z.ZodError): string {
  const issues = error.issues
    .map((issue) => {
      const path = issue.path.map(String).join('.');
      return path === '' ? issue.message : `${path}: ${issue.message}`;
    })
    .join('; ');
  return `Invalid arguments for ${toolName}: ${issues}. Fix the arguments and call ${toolName} again.`;
}

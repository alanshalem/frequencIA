import { z } from 'zod';

// Lo que no ayuda al modelo a elegir argumentos y ocupa tokens en cada pedido. La validación
// real la hace `core` con zod: el schema que ve el modelo solo describe la forma.
const DROPPED_KEYS = new Set([
  '$schema',
  'additionalProperties',
  'minLength',
  'maxLength',
  'minItems',
  'maxItems',
]);
// Límites obvios (índices >= 0, compases >= 1) o que solo protegen al Remote Script (10000
// compases): si el modelo se pasa, zod le devuelve el error claro. Los que orientan (127, 64)
// se quedan.
const OBVIOUS_MINIMUMS = new Set([0, 1]);
const NOISE_MAXIMUM = 1000;

function compact(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(compact);
  if (node === null || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (DROPPED_KEYS.has(key)) continue;
    // z.int() agrega ±MAX_SAFE_INTEGER como límites: tampoco dicen nada.
    if (
      (key === 'maximum' && typeof value === 'number' && value >= NOISE_MAXIMUM) ||
      (key === 'minimum' &&
        typeof value === 'number' &&
        (OBVIOUS_MINIMUMS.has(value) || value <= -Number.MAX_SAFE_INTEGER)) ||
      (key === 'exclusiveMinimum' && value === 0)
    ) {
      continue;
    }
    out[key] = compact(value);
  }
  return out;
}

/** JSON Schema del input de una tool tal como lo ve el modelo (compacto). */
export function toolInputJsonSchema(schema: z.ZodType): Record<string, unknown> {
  return compact(z.toJSONSchema(schema, { io: 'input' })) as Record<string, unknown>;
}

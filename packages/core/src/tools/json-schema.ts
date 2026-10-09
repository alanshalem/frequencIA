import { z } from 'zod';

// Lo que no ayuda al modelo a elegir argumentos y ocupa tokens en cada pedido. La validación
// real la hace `core` con zod: el schema que ve el modelo solo describe la forma.
const DROPPED_KEYS = new Set(['$schema', 'additionalProperties', 'minLength', 'maxLength']);
const SAFE_LIMIT = Number.MAX_SAFE_INTEGER;

function compact(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(compact);
  if (node === null || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (DROPPED_KEYS.has(key)) continue;
    // z.int() agrega ±MAX_SAFE_INTEGER como límites: no dicen nada.
    if (
      (key === 'maximum' && value === SAFE_LIMIT) ||
      (key === 'minimum' && value === -SAFE_LIMIT)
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

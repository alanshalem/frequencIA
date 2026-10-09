import { z } from 'zod';

// Espejo en zod de protocol/schemas/{request,response}.schema.json.
// El test de contrato garantiza que ambos acepten y rechacen exactamente los mismos fixtures.

export const PROTOCOL_VERSION = 1;

export const ERROR_CODES = [
  'BAD_REQUEST',
  'NOT_FOUND',
  'UNSUPPORTED',
  'TIMEOUT',
  'UNAUTHORIZED',
  'INTERNAL',
] as const;

export const errorCodeSchema = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

const idSchema = z.string().min(1).max(64);

export const requestSchema = z.strictObject({
  v: z.literal(PROTOCOL_VERSION),
  id: idSchema,
  cmd: z.string().regex(/^[a-z][a-z0-9_]*$/),
  params: z.record(z.string(), z.unknown()),
});
export type Request = z.infer<typeof requestSchema>;

export const okResponseSchema = z.strictObject({
  v: z.literal(PROTOCOL_VERSION),
  id: idSchema,
  ok: z.literal(true),
  result: z.json(),
});
export type OkResponse = z.infer<typeof okResponseSchema>;

export const errorResponseSchema = z.strictObject({
  v: z.literal(PROTOCOL_VERSION),
  id: idSchema.nullable(),
  ok: z.literal(false),
  error: z.strictObject({
    code: errorCodeSchema,
    message: z.string(),
  }),
});
export type ErrorResponse = z.infer<typeof errorResponseSchema>;

export const responseSchema = z.discriminatedUnion('ok', [okResponseSchema, errorResponseSchema]);
export type Response = z.infer<typeof responseSchema>;

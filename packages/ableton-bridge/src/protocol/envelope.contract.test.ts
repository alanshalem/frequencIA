import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Ajv2020, type AnySchema } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import type { ZodType } from 'zod';

import { requestSchema, responseSchema } from './envelope.js';

// Los JSON Schemas y fixtures de /protocol son la fuente de verdad compartida con Python.
const PROTOCOL_DIR = join(import.meta.dirname, '../../../../protocol');

interface FixtureCase {
  name: string;
  message: unknown;
}

interface FixtureFile {
  valid: FixtureCase[];
  invalid: FixtureCase[];
}

function readJson(relativePath: string): unknown {
  return JSON.parse(readFileSync(join(PROTOCOL_DIR, relativePath), 'utf8'));
}

const contracts: { name: string; zod: ZodType }[] = [
  { name: 'request', zod: requestSchema },
  { name: 'response', zod: responseSchema },
];

describe.each(contracts)('$name envelope contract', ({ name, zod }) => {
  const ajv = new Ajv2020({ strict: true });
  const validateWithJsonSchema = ajv.compile(readJson(`schemas/${name}.schema.json`) as AnySchema);
  const fixtures = readJson(`fixtures/${name}.json`) as FixtureFile;

  it.each(fixtures.valid)('accepts valid fixture: $name', ({ message }) => {
    expect(validateWithJsonSchema(message)).toBe(true);
    expect(zod.safeParse(message).success).toBe(true);
  });

  it.each(fixtures.invalid)('rejects invalid fixture: $name', ({ message }) => {
    expect(validateWithJsonSchema(message)).toBe(false);
    expect(zod.safeParse(message).success).toBe(false);
  });
});

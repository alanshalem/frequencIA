import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';

import { commands, isCommandName } from './commands.js';

const PROTOCOL_DIR = join(import.meta.dirname, '../../../../protocol');
const SCHEMA_SUFFIX = '.schema.json';

interface CommandSchema {
  $defs: Record<string, unknown>;
}

interface Case {
  name: string;
  value: unknown;
}

type Fixtures = Record<'params' | 'result', Record<'valid' | 'invalid', Case[]>>;

function readJson(relativePath: string): unknown {
  return JSON.parse(readFileSync(join(PROTOCOL_DIR, relativePath), 'utf8'));
}

const schemaNames = readdirSync(join(PROTOCOL_DIR, 'schemas/commands'))
  .filter((file) => file.endsWith(SCHEMA_SUFFIX))
  .map((file) => file.slice(0, -SCHEMA_SUFFIX.length))
  .sort();

it('every JSON Schema command has a zod mirror and vice versa', () => {
  expect(Object.keys(commands).sort()).toEqual(schemaNames);
});

describe.each(schemaNames)('%s contract', (command) => {
  if (!isCommandName(command)) throw new Error(`no zod mirror for ${command}`);
  const schema = readJson(`schemas/commands/${command}${SCHEMA_SUFFIX}`) as CommandSchema;
  const fixtures = readJson(`fixtures/commands/${command}.json`) as Fixtures;
  const ajv = new Ajv2020({ strict: true, allowUnionTypes: true });

  describe.each(['params', 'result'] as const)('%s', (part) => {
    const validateWithJsonSchema = ajv.compile({ $defs: schema.$defs, $ref: `#/$defs/${part}` });
    const zod = commands[command][part];

    it.each(fixtures[part].valid)('accepts $name', ({ value }) => {
      expect(validateWithJsonSchema(value)).toBe(true);
      expect(zod.safeParse(value).success).toBe(true);
    });

    it.each(fixtures[part].invalid)('rejects $name', ({ value }) => {
      expect(validateWithJsonSchema(value)).toBe(false);
      expect(zod.safeParse(value).success).toBe(false);
    });
  });
});

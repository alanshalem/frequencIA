import { defineConfig } from 'vitest/config';

// Tests que levantan el Remote Script real (Python, sobre fakes del LOM) y le hablan por TCP.
// Requieren `uv sync` en remote-script/. Corren aparte: `pnpm test:interop`.
export default defineConfig({
  test: {
    include: ['packages/**/*.interop.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});

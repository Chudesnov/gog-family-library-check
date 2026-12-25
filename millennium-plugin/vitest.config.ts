import { defineConfig } from 'vitest/config';

// Starlight provides `millennium` at build time only.
export default defineConfig({ test: { alias: { millennium: new URL('./test/millennium.ts', import.meta.url).pathname } } });

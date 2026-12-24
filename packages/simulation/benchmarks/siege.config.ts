import { defineConfig } from 'vitest/config';

// Keep the deterministic AI playthroughs out of normal unit-test runs.
export default defineConfig({ test: { include: ['benchmarks/siege.ts'], testTimeout: 90_000 } });

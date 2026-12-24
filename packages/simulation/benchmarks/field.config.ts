import { defineConfig } from 'vitest/config'

// Opt in to the long, deterministic bot matches separately from the unit tests.
export default defineConfig({ test: { include: ['benchmarks/field.ts'], testTimeout: 90_000 } })

import { PathOrderSequencer } from '@kasakame/utils/testing/path-order-sequencer'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    setupFiles: 'vitest.setup.ts',
    environment: 'node',
    globals: true,
    passWithNoTests: true,
    // Spawned CLI runs wait on the indexer and LocalNet block time; the suite hooks deploy and seed the platform.
    testTimeout: 120_000,
    hookTimeout: 120_000,
    // Run test files by path, not by Vitest's default size/duration order.
    sequence: { sequencer: PathOrderSequencer },
    tags: [
      { name: 'smoke', description: 'The built binary and one read/write per command family.' },
      { name: 'happy', description: 'Successful user flows.' },
      { name: 'bad', description: 'Rejection and adversarial paths.' },
      { name: 'always', description: 'Independent test; runs alone.' },
    ],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // The bin entry only wires run() to process.exitCode; behavior is covered through src/app/run.ts.
      exclude: [
        'src/index.ts', // Bin entry; behavior is covered through src/app/run.ts.
        'test/**', // Built-binary LocalNet suite.
        'src/**/*.spec.ts', // Offline unit specs.
        'src/commands/test-fixtures.ts', // Shared command fixtures.
      ],
      reporter: ['text', 'json-summary'],
      thresholds: {
        lines: 100,
        branches: 100,
        functions: 100,
        statements: 100,
      },
    },
  },
})

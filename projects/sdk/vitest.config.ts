import { PathOrderSequencer } from '@kasakame/utils/testing/path-order-sequencer'
import { defineConfig } from 'vitest/config'

// https://vitest.dev/config/
export default defineConfig({
  test: {
    setupFiles: 'vitest.setup.ts',
    environment: 'node',
    globals: true,
    passWithNoTests: true,
    clearMocks: true,
    restoreMocks: true,
    unstubEnvs: true,
    projects: [
      {
        test: {
          name: 'unit',
          include: ['src/**/*.spec.ts', 'spec/**/*.spec.ts'],
          setupFiles: ['./src/test/setup/generated.ts'],
        },
      },
      {
        test: {
          name: 'localnet',
          include: ['test/**/*.test.ts'],
        },
      },
    ],
    // Run test files by path, not by Vitest's default size/duration order.
    sequence: { sequencer: PathOrderSequencer },
    tags: [
      { name: 'smoke', description: 'Deployment and basic SDK send-path integration.' },
      { name: 'happy', description: 'Successful user flows.' },
      { name: 'bad', description: 'Rejection and adversarial paths.' },
      { name: 'scale', description: 'Mid-size and large tree proof paths.', timeout: 600_000 },
      { name: 'always', description: 'Independent test; runs alone and after unrelated failures.' },
      { name: 'chain', description: 'Ordered test; shares state with earlier tests in its file.' },
    ],
    // LocalNet integration tests deploy apps and fast-forward blocks, which exceeds the default 5s timeout.
    testTimeout: 120_000,
    coverage: {
      provider: 'v8',
      // The SDK is utils: same 100% gate as the frontend; unreachable defensive branches carry `/* v8 ignore next */` with a reason instead of theater tests.
      include: ['src/**/*.ts'],
      exclude: [
        'src/**/*.spec.ts', // Offline unit specs.
        'src/generated/**', // Generated clients from the contracts package.
        'src/**/test-fixtures.ts', // Shared test fixtures.
        'src/test/**', // Shared test helpers, fakes, and setup.
        'test/**', // LocalNet integration suite.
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

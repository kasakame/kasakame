import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    globalSetup: ['./vitest.global-setup.ts'],
    include: ['src/**/*.spec.ts', 'scripts/**/*.spec.ts'],
    // Shared throwaway DB cleaned with blanket DELETEs: concurrent files would wipe each other's rows.
    fileParallelism: false,
    coverage: {
      provider: 'v8',
      // App modules only; the entries below carry their reason.
      include: ['src/**/*.ts'],
      exclude: [
        'src/index.ts', // Listen entry that starts Fastify on the configured port.
        'scripts/**', // Operator and manual CLI tools.
        // Test files and shared fixtures assert behavior; they are not shipped source.
        'src/**/*.spec.ts',
        'src/**/*.test.ts',
        'src/test-fixtures.ts',
      ],
      thresholds: {
        lines: 100,
        branches: 100,
        functions: 100,
        statements: 100,
      },
    },
  },
})

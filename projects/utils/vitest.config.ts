import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: [
        'scripts/check-comments.ts',
        'scripts/demo/**/*.ts',
        'scripts/localnet/**/*.ts',
        'scripts/run-script.ts',
        'program-hash.ts',
        'testing/**/*.ts',
        'work-tracking/body-links.ts',
        'work-tracking/config.ts',
        'work-tracking/gh.ts',
      ],
      exclude: [
        '**/*.spec.ts',
        // Network tools run against a funded LocalNet or TestNet deployment.
        'scripts/demo/seed.ts',
        'scripts/demo/unseed.ts',
        'scripts/demo/reclaim.ts',
        'scripts/localnet/advance-time.ts',
        'scripts/localnet/fund-account.ts',
        // Release tooling runs npm/GitHub/tarball workflows; the release jobs exercise it end to end.
        'release/**',
        // The issue/automation CLIs need a live GitHub project; their pure config and gh helpers are covered below.
        'work-tracking/show-work-tracking.ts',
        'work-tracking/create-issue.ts',
        'work-tracking/check-issue.ts',
        'work-tracking/epic-automation.ts',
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

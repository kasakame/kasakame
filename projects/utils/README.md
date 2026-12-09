# @kasakame/utils

Private, repo-only helpers shared by the kasakame projects. Never published.

- `@kasakame/utils` - program-hash helpers for the deploy code and tests.
- `@kasakame/utils/testing` - LocalNet platform deploy, account/ledger reads,
  time travel, byte/selector helpers, the shared claim-tree reference
  (`testing/claim-tree`), Node-`assert` checks, and the AlgoKit test logging
  switch (`KASAKAME_TEST_LOG`). Test-only; it imports `algokit-utils` and
  `algosdk`, but no test runner, so consumers keep Vitest or any other runner.
- `release/` - the release workflow tooling in `packaging/`, `publish/`, and
  `smoke/`, run with Node 24 type stripping. `packaging/` holds the tarball
  checks, `publish/` the npm release gates, and `smoke/` the per-package smoke
  entries. They stay out of the packed package (`files` lists only
  `program-hash.ts` and `testing/`).
- `scripts/check-comments.ts` - the repo-wide one-line, 200-character, and
  step-narration comment rule; run `npm run check:comments` or
  `node scripts/check-comments.ts --report` for the baseline table.
- `work-tracking/` - the work-tracking subsystem: the issue creation and
  check-issue scripts, the project, field, and component config, the validator,
  and the epic automation. Run
  `node projects/utils/work-tracking/create-issue.ts --help`,
  `node projects/utils/work-tracking/check-issue.ts --help`,
  `node projects/utils/work-tracking/show-work-tracking.ts --help`, or
  `node projects/utils/work-tracking/epic-automation.ts --help`.

Contract-only helpers (campaign flows, the `ClaimTreeOracle` wrapper, scale
knobs) stay in `projects/contracts/test/utils`; the shared claim-tree reference
lives in `testing/claim-tree`.

## Use

Packages install it from the repo with a `file:` dependency. Each consumer's
`.npmrc` sets `install-links = true`, so npm packs the package into the
consumer's `node_modules` and resolves its dependencies there (a plain symlink
would look for them under `projects/utils`). Re-run `npm install` after editing
the package, or `npm ci` for a clean copy.

The `file:` link is in each consumer's `package.json`, so `npm ci` restores it.

## Commands

```bash
npm run check-types
npm test
npm run test:coverage
npm run lint
npm run format
```

Coverage is 100% over `program-hash.ts`, `testing/**`,
`scripts/check-comments.ts`, and the pure work-tracking config/gh helpers.
Release tooling and the live-project CLIs are documented exclusions.

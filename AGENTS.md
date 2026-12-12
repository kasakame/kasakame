# AGENTS.md

KasaKame is a non-custodial crowdfunding dApp on Algorand: three Algorand TypeScript contracts (`Campaign`, `ClaimsVault`, `Registry`), `@kasakame/constants`, `@kasakame/sdk`, a React + Vite frontend, `@kasakame/cli`, an optional Fastify + Postgres backend, and private `@kasakame/utils`.

## Read before editing

| Area or task | Read and update |
| --- | --- |
| Contract source (`projects/contracts/smart_contracts/**`) or `projects/constants/**` | [`docs/campaign.md`](docs/campaign.md), [`docs/limits.md`](docs/limits.md) (caller model, group adjacency, cap saturation, final-day goal protection, box/asset/foreign-app rules, Registry hash bundling) |
| Claim-tree math, proofs, or security invariants | [`docs/claim-tree-protocol.md`](docs/claim-tree-protocol.md) |
| System architecture, deployments, or Registry upgrades | [`docs/architecture.md`](docs/architecture.md) |
| SDK (`projects/sdk/**`) | [`docs/sdk.md`](docs/sdk.md) |
| Frontend (`projects/frontend/**`) | [`docs/frontend.md`](docs/frontend.md) |
| CLI (`projects/cli/**`) | [`docs/cli.md`](docs/cli.md) |
| Backend (`projects/backend/**`) | [`docs/backend.md`](docs/backend.md) |
| Tests, LocalNet, or coverage lanes | [`docs/testing.md`](docs/testing.md) and `kasakame-testing` |
| CI workflows or package releases | [`docs/ci.md`](docs/ci.md) (and `kasakame-release` for releases/TestNet deploys) |
| Layout, moves, lint, formatting, or packaging | [`docs/conventions.md`](docs/conventions.md) and `kasakame-structure` |
| Issues, branches, PRs, or Project #1 | `AGENTS.md`, [`docs/work-tracking.md`](docs/work-tracking.md), `kasakame-workflow`, [`.github/ISSUE_TEMPLATE/`](.github/ISSUE_TEMPLATE/), [`.github/pull_request_template.md`](.github/pull_request_template.md) |

When a change falls in a row, update every file listed there in the same change, or record in the PR why not.

### Skills

Load the matching project skill before starting:

| Skill | Load when |
| --- | --- |
| `kasakame-workflow` | Issues, branches, PRs, local gate, or CI (with `git-workflow`) |
| `kasakame-structure` | Adding, moving, splitting, renaming, or deduplicating files or packages |
| `kasakame-testing` | Running, writing, or triaging tests and verification lanes |
| `kasakame-release` | User-invoked for multi-package releases or TestNet deploy fan-outs |
| `kasakame-security-audit` | User-invoked for security reviews or audits |

## Domain invariants

- **Contract is the source of truth;** the indexer is only a read model.
- **Preserve the six protocol requirements** in [`docs/claim-tree-protocol.md`](docs/claim-tree-protocol.md) §18.
- **Keep the UI normal:** hide chain and storage internals (CIDs, hashes, raw JSON, transaction mechanics) and keep users inside the app. One click triggers only the approvals the protocol requires.
- **Successful-campaign creator inactivity is intentional product behavior.** Only the creator can claim; unclaimed funds stay locked and backers cannot refund. Never add a timeout fallback or platform sweep for successful campaigns. (The 730-day refund window applies only to failed campaigns.)
- **Verify Algorand behavior before coding or documenting.** Check [Algorand Developer Docs](https://dev.algorand.co/) and [Ledger Parameters](https://specs.algorand.co/ledger/ledger-parameters) (citations live in [`docs/limits.md`](docs/limits.md)) and test ambiguous behavior on LocalNet.

## Workspace rules

- **SDK vocabulary:** consumers compare error codes, types, skip reasons, and event names through `@kasakame/sdk` exports. `projects/sdk/spec/consumer-literals.spec.ts` enforces zero raw error-code literals in the frontend and CLI.
- **Shared packages:** repo/test helpers live in `projects/utils`; protocol constants in `projects/constants/src/index.ts` (one file of direct `export const` declarations; rebuild and commit `dist/` with `src/`). Contracts import `@kasakame/constants/source`; other packages import `@kasakame/constants`.
- **Generated vs committed artifacts:** `projects/contracts/smart_contracts/artifacts/` and `projects/sdk/src/generated/` are gitignored and rebuilt on demand. `projects/constants/dist/`, `projects/sdk/sdk-spec.yaml`, and `projects/sdk/src/claim-tree/claim-tree.vectors.ts` are committed and verified in CI.
- **Testing unreleased SDK changes:** build `projects/sdk`, then run `npm install --no-save --install-links "file:../sdk"` in `projects/frontend` or `projects/cli`; `npm ci` restores the published package.
- **Env files:** contracts and frontend use per-network `.env.localnet` and `.env.testnet` files from templates; `projects/backend` uses `projects/backend/.env`. Never commit secrets, mnemonics, or API keys.
- **Comments:** one line, at most 200 characters, explaining why. Checked by `node projects/utils/scripts/check-comments.ts`.
- **Docs sync:** update the owning doc, README, skill, or `AGENTS.md` in the same change when behavior, commands, limits, layout, or process changes.
- **Commands:** run commands as written without `--no-color` or `NO_COLOR`.

## Workflow and verification

- **Issue first, then branch, then PR.** Create issues with `node projects/utils/work-tracking/create-issue.ts` (never raw `gh issue create`). Use Conventional Commits (`<= 72` chars), branch `type/N-slug`, one issue per PR, and squash merge. Never push to `main`, create a worktree, commit, push, or merge without explicit approval; propose a commit message first.

### Planning and implementing

1. Start from the issue acceptance criteria and the PR template; plan each bullet as a Changes entry naming the files, tests, and docs you expect to touch.
2. Reuse before writing: search for the existing owner and helper, and keep one copy of each rule.
3. When a rule would live in two packages, move it to the shared home (`@kasakame/utils` for repo/test tooling, `@kasakame/sdk` for runtime domain logic) or state in the PR why the duplication is intentional.
4. Keep validation parity across trust boundaries, and preserve error output and exit behavior when swapping shared helpers.
5. Name the test covering each new branch and rejected input as you add it.
6. Pick the verification lane for each acceptance bullet (offline spec, LocalNet suite, build/size, or manual steps); load `kasakame-testing`, and ask before LocalNet, heavy tests, or seed/deploy scripts that spend ALGOs.
7. Keep one concern per branch and PR: structural moves, process/docs changes, and behavior changes do not share a branch.
8. Stop on red: a known failing check blocks completion; report the exact command and log.

### Before proposing a commit

1. Re-read the issue acceptance criteria and confirm every bullet is in Changes with its file and test; re-read the owning docs from the Read and update table, because grep finds names, not stale claims.
2. Read `git diff main...HEAD` cold and fix what you see before the commit.
3. Grep configs, coverage includes, skills, and `AGENTS.md` for moved or renamed paths, symbols, commands, limits, and process rules.
4. Confirm the docs and tests are current, or state in the PR why not.

A commit is ready when every item holds.

A repeated review finding updates the owning rule in `AGENTS.md`, a skill, or a template in the same change.

- **Required gate:** `Gate` in `build-and-test` must pass. Locally, run `format`, `lint`, `check-types`, and `test:coverage` in affected packages, plus repo checks (`npx --yes markdownlint-cli2@0.23.2`, `npm run lint:docs --prefix projects/utils`, `node projects/utils/scripts/check-comments.ts`).
- **Contract changes:** treat size, MBR, fee, and program-hash changes as measured tradeoffs; run `npm run build`, `test:size`, `test:measure`, and `test:integration`, and record deltas in [`docs/limits.md`](docs/limits.md).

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

When a change falls in a row, read every file listed there (plus any touched package `README.md`) before editing, and update any whose claims changed — or note in the PR why none changed.

On-demand skills (`disable-model-invocation: true`): `kasakame-release` for multi-package releases and TestNet deploy fan-outs; `kasakame-security-audit` for security reviews and audits.

## Domain invariants

- **Contract is the source of truth;** the indexer is only a read model.
- **Preserve the six protocol requirements** in [`docs/claim-tree-protocol.md`](docs/claim-tree-protocol.md) §18.
- **Keep the UI normal:** hide chain and storage internals (CIDs, hashes, raw JSON, transaction mechanics) and keep users inside the app. One click triggers only the approvals the protocol requires.
- **Successful-campaign creator inactivity is intentional product behavior.** Only the creator can claim; unclaimed funds stay locked and backers cannot refund. Never add a timeout fallback or platform sweep for successful campaigns. (The 730-day refund window applies only to failed campaigns.)
- **Verify Algorand behavior before coding or documenting.** Check [Algorand Developer Docs](https://dev.algorand.co/) and [Ledger Parameters](https://specs.algorand.co/ledger/ledger-parameters) (citations live in [`docs/limits.md`](docs/limits.md)) and test ambiguous behavior on LocalNet.

## Workspace rules

- **SDK vocabulary:** consumers compare error codes, types, skip reasons, and event names through `@kasakame/sdk` exports. `projects/sdk/spec/consumer-literals.spec.ts` enforces zero raw error-code literals in the frontend and CLI.
- **Shared packages:** repo/test helpers live in `projects/utils`; protocol constants in `projects/constants/src/index.ts` (one file of direct `export const` declarations; rebuild and commit `dist/` with `src/`). Contracts import `@kasakame/constants/source`; other packages import `@kasakame/constants`.
- **Package READMEs:** published package READMEs omit Repository and Issues links; npmjs renders both from `package.json`.
- **Generated vs committed artifacts:** `projects/contracts/smart_contracts/artifacts/` and `projects/sdk/src/generated/` are gitignored and rebuilt on demand. `projects/constants/dist/`, `projects/backend/openapi.yaml`, `projects/sdk/sdk-spec.yaml`, and `projects/sdk/src/claim-tree/claim-tree.vectors.ts` are committed and verified in CI.
- **Package dependency chain and release-first rule:** follow [`docs/architecture.md#package-dependency-graph`](docs/architecture.md#package-dependency-graph) (`contracts` and `constants` upstream → `sdk` → `cli`, `frontend`, `backend`, and `utils` demo scripts; `backend` consumes workspace constants via `file:../constants`, published `@kasakame/sdk`, and dev-only `@kasakame/contracts`/`@kasakame/utils` for LocalNet tests). Downstream feature PRs consume published upstream versions after the upstream release and consumer bump; use `file:../sdk` or `SDK_SPECS=local` only when verifying unreleased upstream changes, and restore published deps with `npm ci`.
- **Source compatibility:** every PR leaves the affected local chain buildable and tested. Prefer additive upstream changes; when a breaking upstream change requires direct-dependent updates, include only the minimal compatibility fixes in that PR.
- **Env files:** contracts and frontend use per-network `.env.localnet` and `.env.testnet` files from templates; `projects/backend` uses `projects/backend/.env`. Never commit secrets, mnemonics, or API keys.
- **Comments:** one line, at most 200 characters, explaining why. Checked by `node projects/utils/scripts/check-comments.ts`.
- **Docs sync:** update the owning doc, README, skill, or `AGENTS.md` in the same change when behavior, commands, limits, layout, or process changes.
- **Commands:** run commands as written without `--no-color` or `NO_COLOR`.

## Workflow and verification

- **Issue first, then branch, then PR:** load `kasakame-workflow` (with `git-workflow`) for the working loop, Project #1, and local gate. Create issues with `node projects/utils/work-tracking/create-issue.ts` (never raw `gh issue create`). Use Conventional Commits (`<= 72` chars), branch `type/N-slug`, one issue per PR, and squash merge. Never push to `main`, create a worktree, commit, push, or merge without explicit approval; propose a commit message first.
- **One concern per issue and PR:** group by shared behavior, subsystem, or invariant rather than package or audit pass alone; structural moves, process/docs changes, and behavior changes stay on separate branches. Aim for ~50–400 added lines of hand-written code and tests per PR, propose the split upfront for larger features or review follow-ups, and open a follow-up issue for repeated review findings instead of hitchhiking ([`docs/work-tracking.md#slicing-and-sizing`](docs/work-tracking.md#slicing-and-sizing)).
- **Shared homes:** when a rule would live in two packages, move it to `@kasakame/utils` (repo/test tooling) or `@kasakame/sdk` (runtime domain logic), or state in the PR why the duplication is intentional.
- **Verification lanes:** load `kasakame-testing`; ask before running LocalNet, heavy tests, or seed/deploy scripts that spend ALGOs.
- **Required gate:** `Gate` in `build-and-test` must pass. Locally, run `format`, `lint`, `check-types`, and `test:coverage` in affected packages, plus repo checks (`npx --yes markdownlint-cli2@0.23.2`, `npm run lint:docs --prefix projects/utils`, `node projects/utils/scripts/check-comments.ts`).
- **Contract changes:** treat size, MBR, fee, and program-hash changes as measured tradeoffs; run `npm run build`, `test:size`, `test:measure`, and `test:integration`, and record deltas in [`docs/limits.md`](docs/limits.md).

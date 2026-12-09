# AGENTS.md

Guidance for AI coding agents (and contributors) working in this repository.

## What this is

kasakame is a non-custodial crowdfunding dApp on Algorand, built as an AlgoKit
workspace: an Algorand TypeScript smart contract plus a React + Vite frontend.

## Skills and docs

Load the repository skill for the work:

- `.agents/skills/kasakame-workflow` - project IDs, issue hierarchy, issue creation, branches, commits, PRs, local gate, and CI.
- `.agents/skills/kasakame-testing` - offline and LocalNet lanes, coverage gates, test naming, and failure triage.
- `.agents/skills/kasakame-structure` - ownership, folder maps, naming, import boundaries, and moves.

Read the area doc before changing behavior: [`docs/campaign.md`](docs/campaign.md) (contract), [`docs/limits.md`](docs/limits.md) (size, MBR, fees), [`docs/claim-tree-protocol.md`](docs/claim-tree-protocol.md) (tree and security), [`docs/sdk.md`](docs/sdk.md), [`docs/frontend.md`](docs/frontend.md), [`docs/cli.md`](docs/cli.md), [`docs/testing.md`](docs/testing.md), [`docs/ci.md`](docs/ci.md), [`docs/work-tracking.md`](docs/work-tracking.md), [`docs/conventions.md`](docs/conventions.md), and [`docs/design.md`](docs/design.md).

## Layout

- `projects/contracts/` - AlgoKit contract project; source in `smart_contracts/<name>/contract.algo.ts`, tests in `test/`, deploy code in `deploy/`.
- `projects/sdk/` - published `@kasakame/sdk`: claim-tree math, reads, and transaction assembly.
- `projects/frontend/` - React + Vite dApp.
- `projects/cli/` - published `@kasakame/cli` escape-hatch CLI.
- `projects/backend/` - optional Fastify + Postgres user service.
- `projects/utils/` - private repo and LocalNet test helpers.
- `projects/constants/` - published protocol, fee, and AVM values.
- `docs/` - technical docs. `.agents/skills/` - repository skills. `.github/` - issue forms and workflows. [`README.md`](README.md) - overview and docs map.

The per-package map, naming, import boundaries, and move checklist are in the
structure skill and [`docs/conventions.md#code-layout`](docs/conventions.md#code-layout).

## Commands

Bootstrap once with `algokit project bootstrap all`; start LocalNet with
`algokit localnet start`.

Each package runs `npm run format`, `npm run lint`, `npm run check-types`, and
`npm run test:coverage`. `algokit project run lint|format|check-types` applies to
the workspace.

Repo checks: `npx --yes markdownlint-cli2@0.23.2`,
`npm run lint:docs --prefix projects/utils`, and
`node projects/utils/scripts/check-comments.ts`. Lint Markdown after editing it.

The full command table, test lanes, and gates are in the workflow and testing
skills and [`docs/testing.md`](docs/testing.md).

## How to work

- Read [`README.md`](README.md) and the relevant `docs/` page before changing behavior.
- Issue first, then branch, then PR. Use the workflow skill. Never push to `main`, create a worktree, or merge a PR without explicit approval.
- The contract is the source of truth; the indexer is only a read model.
- Preserve the six protocol requirements in [`docs/claim-tree-protocol.md`](docs/claim-tree-protocol.md) §18.
- Keep the UI normal: never surface chain or storage internals (CIDs, hashes, hand-authored JSON, transaction mechanics) and never send users to external tools. Approvals follow user intent: one click, only the approvals the protocol requires.
- Successful-campaign creator inactivity is accepted product behavior. The creator must claim; if they disappear, funds stay locked and backers cannot refund. Do not add a protocol fallback, sweep successful campaigns to the platform, or treat it as a bug. Notifications may remind the creator. The failed-campaign refund window is a different path.
- Confirm Algorand behavior against the official docs in [References](#references) before writing code or docs. Cite the source. Test ambiguous behavior on LocalNet.
- Update the owning doc, README, or skill in the same change when behavior, commands, or conventions change.
- Run commands as written; leave `--no-color` and `NO_COLOR` out of commands, scripts, and CI.

## Contract invariants

Read [`docs/campaign.md`](docs/campaign.md) and [`docs/limits.md`](docs/limits.md)
before touching `smart_contracts/**/contract.algo.ts`. The load-bearing rules:

- Every user action is a top-level call (`Global.callerApplicationId == 0`): Campaign `create/pledge/cancelPledge/refund/claim/delete`, Vault `create/credit/refund/settleOpen/finalize/releaseClaimed`, and Registry `create/register/unregister`. The campaign-driven vault methods (`payBack`, `payClaim`, `settle`, `notifyDelete`) and `Registry.isRegistered` are inner-callable.
- Payment-consuming groups have a fixed order: payment immediately before `Campaign.pledge`, matching `Vault.credit` immediately after the pledge and final in the group, and the vault requires the pledge immediately before it. `Registry.register` is final. `[unregister, delete]` is an atomic pair, with `delete` immediately after `unregister`; both are `NoOp` calls. `ClearState` is rejected.
- The claim-tree cap is `MAX_TREE_SIZE = 2¹⁹ − 1` in `@kasakame/constants`. At the cap with `raised < goal`, `Vault.settleOpen` settles before the deadline, and `Campaign.delete` plus `Registry.unregister` treat the campaign as failed-in-fact.
- Final-day goal protection: `Campaign.cancelPledge` rejects a cancel in the final 24 hours that drops a campaign at or above its goal below the goal. Cancels that keep the goal, or happen in an already-below-goal campaign, are allowed. `refund` is unaffected. A one-day campaign is entirely inside the window.
- `app_global_get_ex` fails on deleted apps. Vault logic never reads a possibly-deleted campaign; use the vault-local markers (`root`, `N`, `settledAt`) written by `settle`.
- Box access needs declared `boxReferences` on the outer call. Keep BoxMap keys derivable from ABI arguments; keys derived from inner-created ids cannot be declared. Inner app calls use raw ARC-4 selectors, and a readonly bool arrives as `lastLog` (`0x151f7c75` + `0x80`/`0x00`).
- Foreign app global state reads use `op.AppGlobal.getExUint64`/`getExBytes`. Foreign box reads have no opcode; derive lookups from caller-supplied ids verified against local mappings.
- Inner asset transactions and `op.AssetHolding.assetBalance` need the asset in the outer call's foreign assets. A zero-amount asset transfer opts in only when sender equals receiver.
- Locked is not spent: app/box MBR and the registration deposit are locked and recoverable; transaction fees are spent. [`docs/limits.md`](docs/limits.md) records which side funds each box and balance.
- A campaign program change changes the Registry `campaignProgramHash` (`sha256(itob(approval.length) ‖ approval ‖ clear)`). Plan the new Registry + Vault bundle, update the deploy script, tests, docs, specs/SDK, and deploy. The hash, Vault hash, sweep target, and refund window are fixed at Registry `create`.
- The no-surcharge page limit and the pinned sizes, MBR, fees, and input bounds are in [`docs/limits.md`](docs/limits.md). Update the pins and the doc together.
- The Registry and Vault accounts must stay funded for their boxes.

## Conventions

- Consumers use the SDK vocabulary. Compare error codes, types, skip reasons, and event names through the maps, types, and predicates exported by `@kasakame/sdk`. When a consumer needs a comparison the SDK does not express, add the symbol or predicate to the SDK. `projects/sdk/spec/consumer-literals.spec.ts` fails on error-code literals in the frontend and CLI.
- Shared helpers live in `projects/utils`; shared protocol values in `projects/constants`. Contracts import `@kasakame/constants/source`; the other packages import the package name. Keep `projects/constants/src/index.ts` a single file of direct `export const` declarations; rebuild and commit `dist` with `src`.
- Comments stay on one line and at most 200 characters, and explain why. Run `node projects/utils/scripts/check-comments.ts`.
- Generated output is gitignored: `projects/contracts/smart_contracts/artifacts/` and `projects/sdk/src/generated/`. Rebuild; never edit or commit them. `projects/constants/dist`, `projects/sdk/sdk-spec.yaml`, and `projects/sdk/src/claim-tree/claim-tree.vectors.ts` are committed and checked.
- The frontend and CLI consume the published SDK. To test unreleased SDK changes, build the SDK, then install the packed local copy with `npm install --no-save --install-links "file:../sdk"` in the consumer; `npm ci` restores the published package.
- Env files are per network: `.env.localnet` and `.env.testnet` from the committed templates. Never a shared `.env`. Never commit secrets, mnemonics, or API keys.
- Package READMEs and metadata follow the published-package shape; the release workflows pack and smoke-test the tarballs. See [`docs/conventions.md#published-packages`](docs/conventions.md#published-packages) for the shape and [`docs/conventions.md`](docs/conventions.md) for lint, format, TypeScript, naming, and layout rules.

## Testing

Use the testing skill. Every package has `test` and `test:coverage`; the coverage
gates are 100% where configured. Offline tests are `*.spec.ts(x)`; LocalNet suites
are `test/NN-*.test.ts`; fixtures live in `test/utils/`. Add or update tests with
the code. Cap-scale suites run only in the `heavy-tests` workflow.

## Definition of done

A ticket is done when its acceptance criteria are met and the linked PR is merged.
Run format, lint, check-types, and the relevant tests before opening the PR; fix
every failure. Contract changes also run `npm run build`, `test:size`,
`test:measure`, and the LocalNet lane, and record the size/MBR/fee/opcode deltas
in [`docs/limits.md`](docs/limits.md).

## Commits & pull requests

Never commit or push automatically; propose a message first. Use Conventional
Commits (`type(scope): description`, imperative, at most 72 characters), branch
`type/N-slug`, one issue per PR, the PR template, and squash merge. The `main`
ruleset requires a PR and the `Gate` check; do not merge without explicit
approval. The workflow skill has the full guide.

## Work tracking

Work is tracked in the [KasaKame project](https://github.com/orgs/kasakame/projects/1).
Every ticket has a type, parent, `Component`, `Priority`, and `Effort`; every
ticket belongs to an epic and every epic to a component. Create issues with
`node projects/utils/work-tracking/create-issue.ts`, never raw `gh issue create`.
Write issue and PR references as links: bare #123, full GitHub URLs for files.
The workflow skill and [`docs/work-tracking.md`](docs/work-tracking.md) have the
commands, fields, automation, and validation.

## References

Official Algorand docs - consult these (and cite them in `docs/`) instead of
working from memory on protocol details:

- [Applications](https://dev.algorand.co/concepts/smart-contracts/apps/) - app lifecycle, `DeleteApplication`, inner transactions.
- [Box Storage](https://dev.algorand.co/concepts/smart-contracts/storage/box/) - box MBR, box deletion, app-deletion caveats.
- [Inner Transactions](https://dev.algorand.co/concepts/smart-contracts/inner-txn/) - app-account payments and inner-txn fees.
- [Protocol parameters](https://dev.algorand.co/concepts/protocol/protocol-parameters/) - program size/pages, opcode budget, app args, box and state limits.
- [Smart contract costs & constraints](https://dev.algorand.co/concepts/smart-contracts/costs-constraints/) - MBR formulas, program size, fees.
- [Fees](https://dev.algorand.co/concepts/transactions/fees/) - minimum fee, larger-transaction surcharge, fee pooling.
- [AVM](https://dev.algorand.co/concepts/smart-contracts/avm/) - execution model, resource availability, stack and program limits.
- [Ledger parameters](https://specs.algorand.co/ledger/ledger-parameters) - exact consensus values (`MaxAppTotalProgramLen`, `MaxExtraAppProgramPages`, MBR parameters, box limits).
- [Transaction Types](https://dev.algorand.co/concepts/transactions/types/) - payment `close`, application call transaction kinds.
- [Indexer REST API](https://dev.algorand.co/reference/rest-api/indexer/) - application `deleted` / `deleted-at-round`, `include-all`, box lookup.
- [Algorand TypeScript](https://dev.algorand.co/get-started/algokit/) - AlgoKit and `algorand-typescript` entry points.

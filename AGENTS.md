# AGENTS.md

Guidance for AI coding agents (and contributors) working in this repository.

## What this is

kasakame is a non-custodial crowdfunding dApp on Algorand, built as an AlgoKit
workspace: an Algorand TypeScript smart contract plus a React + Vite frontend.

## Layout

- `projects/contracts/` - AlgoKit contract project (Algorand TypeScript → AVM)
  - `deploy/` - deploy runner, deployer-account resolution, Registry/Vault deploy configs, and refund-window/sweep-target parsing
  - `scripts/` - demo seed/unseed (`demo/`) and the LocalNet clock/funding helpers
  - `test/` - LocalNet suites (`00-contract-deploy`, `01-deploy-command`, ...), run in path order
  - `test/utils/` - contract-only LocalNet fixtures, campaign flows, the reference-oracle wrapper and `oracle.py`, scale knobs, and the compiled-size snapshot
  - `test/formulas.spec.ts`, `test/size-budget.spec.ts` - offline pins for the fee formulas, embedded selectors, compiled size, and app MBR
  - `smart_contracts/campaign/contract.algo.ts` - the `Campaign` app
    (`create`, `pledge`, `cancelPledge`, `refund`, `claim`, `delete`); its
    escrow is never funded and holds nothing
  - `smart_contracts/claimsvault/contract.algo.ts` - the `ClaimsVault`: pooled
    refund escrow (`create`, `credit`, `payBack`, `payClaim`, `settle`,
    `settleOpen`, `refund`, `notifyDelete`, `releaseClaimed`, `finalize`)
  - `smart_contracts/registry/contract.algo.ts` - the ownerless on-chain `Registry`
    (Campaign and Vault program hashes, sweep target, and refund window fixed at
    `create`; permissionless one-time `bindVault`; `register`/`unregister`, readonly
    `isRegistered`)
  - `smart_contracts/artifacts/` - **generated** (compiled TEAL, ARC-32/56 specs, clients)
- `projects/frontend/` - React + Vite + TypeScript dApp. `src/features/campaigns/`
  groups pages under `browse/`, `create/`, `detail/`, and `pledges/`, with
  `shared/` for cross-page pieces; `features/account/` and `features/layout/`
  hold the owner pages and app chrome; `lib/backend/` holds the optional backend
  client, `lib/` the other adapters and singletons, and `test/` shared test helpers.
- `projects/utils/` - private `@kasakame/utils` repo helpers: the `.` entry holds
  production-neutral hash/selector/bytes helpers, `./testing` holds LocalNet
  deploy/ledger helpers. Never published; consumers link it with a `file:`
  dependency. See [`projects/utils/README.md`](projects/utils/README.md).
- `projects/constants/` - public `@kasakame/constants` protocol, fee, and AVM
  values. The `.` entry is the compiled package; `./source` is the TypeScript
  source the contract compiler imports. One `src/index.ts`; `dist` is committed
  so consumers can install the package without a build step. See
  [`projects/constants/README.md`](projects/constants/README.md).
- `projects/sdk/` - `@kasakame/sdk`: claim-tree math, campaign reads, and
  transaction assembly (the chain layer the frontend consumes).
  `src/events.ts` owns the event catalog; `src/codes.ts` owns the code maps and
  types; `src/operations.ts` owns one named constant per operation, the operation
  table, kinds, events, and entry types; `src/errors.ts` holds the error behavior,
  lookup table, matcher, classifier, and predicates; `spec/` holds the spec-only
  per-operation errors, contract methods, and public role registry;
  `scripts/spec.ts` generates `sdk-spec.yaml` from the public surface and those
  tables;
  `src/chain/` holds generated clients, the read wrapper,
  logging, fees, vault reads, clock, and indexers;
  `src/runtime/` holds config and logging;
  `src/transactions/` holds submission, retry, and transaction assembly; domain folders
  keep code next to its specs; `test/` holds the LocalNet suite; see
  [`docs/sdk.md`](docs/sdk.md) for the migration order
- `projects/cli/` - `@kasakame/cli`: standalone escape-hatch CLI
  (refund/withdraw/claim/delete and vault cleanup by app ID; wallet or mnemonic
  signing). `src/app/` is the CLI shell, `src/auth/` holds the signer selector,
  mnemonic, and WalletConnect, `src/commands/` holds one module per command, and
  `test/` holds the built-binary LocalNet lane; see [`docs/cli.md`](docs/cli.md)
- `projects/backend/` - optional Fastify + Postgres user service
  (wallet-signature auth, profiles/settings storage, pinning and catalog).
  `src/app.ts` composes the service; `auth/`, `profiles/`, and `uploads/` hold
  one concern per folder, `http.ts` holds the shared HTTP helpers, and
  `test-fixtures.ts` holds the shared auth test helpers.
- [`docs/`](docs/) - technical docs: [`architecture.md`](docs/architecture.md)
  (overview), [`campaign.md`](docs/campaign.md) (contract reference),
  [`claim-tree-protocol.md`](docs/claim-tree-protocol.md) (tree math and
  security), [`frontend.md`](docs/frontend.md), [`cli.md`](docs/cli.md)
  (escape-hatch CLI: signers, commands, networks, self-hosting),
  [`sdk.md`](docs/sdk.md) (SDK package design and migration order),
  [`testing.md`](docs/testing.md),
  [`work-tracking.md`](docs/work-tracking.md) (hierarchy, issue fields, and
  views), [`ci.md`](docs/ci.md), [`conventions.md`](docs/conventions.md)
  (lint/format/tsconfig rules), [`design.md`](docs/design.md) (product plan)
- `.github/ISSUE_TEMPLATE/` - issue forms for Task, Bug, Feature, Epic, and Component
- [`README.md`](README.md) - project overview, quick start, and docs map

## Code layout

The canonical ownership table, folder maps, naming rules, import boundaries, and
move/split playbook are in
[`docs/conventions.md#code-layout`](docs/conventions.md#code-layout).

- Put new code in the package that owns the concept; use the existing helper before adding another.
- Folder = concern, file = concept; split by operation and move the tests and fixtures with the code.
- Frontend features expose `features/<domain>/index.ts`; lower layers never import features.
- SDK generated clients are reached only through `chain/clients.ts`, and
  generated contract assert data through `src/codes.ts` and `src/errors.ts`.
  `src/events.ts`, `src/codes.ts`, and `src/operations.ts` own the runtime
  vocabulary; `spec/` owns the spec-only declarations.
- CLI follows `app -> commands -> auth`; backend feature folders do not import `app.ts`.
- Node packages use kebab-case file names; frontend components are PascalCase and frontend modules/hooks camelCase.

## Commands

Run from the repo root unless noted.

```bash
algokit project bootstrap all    # install deps for contracts + frontend + sdk + cli + backend + utils + constants
algokit localnet start           # start algod + indexer (Docker)

npx --yes markdownlint-cli2@0.23.2        # markdownlint across all docs (add --fix to autofix)
npm run lint:docs --prefix projects/utils  # lint TS/JS fenced blocks in docs and package READMEs
git ls-files -z '*.sh' '*.bash' | xargs -0 -r shellcheck  # ShellCheck all tracked shell scripts
node projects/utils/scripts/check-comments.ts  # one-line/200-char/narration rule (--report for the baseline)

cd projects/contracts
npm run build                    # compile contracts + generate typed clients
npm run check-types              # tsc --noEmit
npm run lint                     # ESLint (also: npm run lint:fix)
npm run format                   # Prettier check (also: npm run format:fix)
npm test                         # offline simulator + deploy/scripts specs
npm run test:coverage            # 100% offline coverage gate
npm run test:integration         # LocalNet integration lane (PR gate)
npm run test:integration:logs    # same lane with AlgoKit logs (KASAKAME_TEST_LOG=debug)
npm run test:deploy:localnet     # deploy-script smoke only (the 08 LocalNet file)
npm run test:size                # compiled size/page/schema/MBR/hash pins
npm run test:measure             # opt-in cost/opcode report (LocalNet + build)
npm run test:measure:update      # refresh test/utils/contract-opcodes.json
npm run test:cap:failed          # cap-scale failed campaign (heavy-tests workflow, CI only)
npm run test:cap:claimed         # cap-scale claimed campaign (heavy-tests workflow, CI only)
npm run localnet:advance         # shift the LocalNet clock (SECONDS=...)
npm run localnet:fund            # fund an address from the dispenser (ADDRESS=..., ALGO=...)
npx vitest list test -t "<ID>"  # find the file that owns a test ID
npx vitest run test -t "<ID>"   # one test by ID (chain tests need the whole file)

cd ../utils
npm run check-types              # tsc --noEmit
npm test                         # Vitest
npm run test:coverage            # 100% coverage gate
npm run lint                     # ESLint
npm run format                   # Prettier check

cd ../constants
npm run build                    # tsc emit to dist
npm run check-types              # tsc --noEmit
npm test                         # Vitest
npm run test:coverage            # 100% coverage gate
npm run lint                     # ESLint
npm run format                   # Prettier check

cd ../frontend
npm run dev:localnet             # Vite with the LocalNet env (published SDK)
npm run check-types              # tsc --noEmit
npm run test:coverage            # 100% coverage gate
npm run lint                     # ESLint (+ react/react-hooks plugins)
npm run format                   # Prettier check

cd ../sdk
npm run build                    # codegen + tsc emit to dist (needs @kasakame/contracts; SDK_SPECS=local uses the contracts build)
npm run codegen                  # regenerate clients from @kasakame/contracts
npm run spec:report              # regenerate sdk-spec.yaml from the source
npm run spec:check               # fail when sdk-spec.yaml is stale
npm pack --dry-run               # inspect the published package contents
npm run check-types              # tsc --noEmit
npm run lint                     # ESLint
npm run format                   # Prettier check
npm run test:coverage            # 100% coverage gate
npm run test:integration         # LocalNet (requires algokit localnet start + generated clients for the target contracts)
npm run test:integration:logs    # same lane with AlgoKit logs (KASAKAME_TEST_LOG=debug)

cd ../cli
npm run build                    # tsc emit to dist
npm run check-types              # tsc --noEmit
npm run lint                     # ESLint
npm run format                   # Prettier check
npm run test:coverage            # Vitest
npm run test:integration         # builds dist, then the LocalNet lane

cd ../backend                    # optional API; Postgres via docker compose
npm run db:migrate               # apply migrations
npm run dev                      # Fastify in watch mode
npm run check-types              # tsc --noEmit
npm run lint                     # ESLint
npm run format                   # Prettier check
npm run test:coverage            # 100% coverage gate
```

Or from the repo root: `algokit project run lint` / `algokit project run format` /
`algokit project run check-types` applies to every project in the workspace.

## How to work

- Read [`README.md`](README.md) and the relevant file under [`docs/`](docs/) **before**
  changing behavior.
- **Issue first, then branch, then PR.** Create the issue before the branch. Create
  the branch with `gh issue develop <N> --name type/N-slug --checkout`; the linked
  branch closes the issue on merge. If the branch is not linked, add a `Closes`
  line with the issue number to the PR body. Never push to `main`. Do not create
  worktrees or merge a PR without explicit approval.
- The contract is the source of truth; the indexer is only a read model.
- **Preserve the six protocol requirements.** Any change must keep the A–F scorecard in
  [`claim-tree-protocol.md`](docs/claim-tree-protocol.md) §18 satisfied; update the scorecard in the
  same change set if a change deliberately trades one off.
- **Keep the UI normal.** Never surface chain or storage internals (CIDs, hashes, hand-authored JSON,
  transaction mechanics) in the interface, and never send users to external tools to shuttle data
  back in. Approvals follow user intent: one click, only the approvals the protocol structurally requires.
- **Successful-campaign creator inactivity is accepted product behavior.** A successful campaign's
  creator must claim; if they disappear, the funds stay locked and backers cannot refund. Do not add
  a protocol fallback, do not sweep successful campaigns to the platform, and do not treat this as a
  bug. Notifications may remind the creator later. The failed-campaign refund window is a different
  path and does not apply here.
- **Confirm assumptions against real documentation.** Algorand behavior (box MBR,
  app lifecycle, indexer retention, transaction semantics, inner-txn fees) changes
  over time and is easy to misremember. Do not assert how the chain works from
  memory - check the official Algorand docs (see [References](#references)) before
  writing docs or code that depends on a protocol detail, and cite the source in
  the docs. When the docs are ambiguous, test on LocalNet rather than guessing.
- When you edit any Markdown file, lint it with the command in
  [Commands](#commands).
- **Run commands as written.** Leave `--no-color` and `NO_COLOR` out of
  commands, package scripts, and CI; each tool decides from its output stream.

## Contract size, storage, and fees

The compiled size, page count, app MBR, box MBR, and transaction fees are part of
the product contract. The pinned values and the AVM limits are in
[`docs/limits.md`](docs/limits.md); read it before touching
`smart_contracts/**/contract.algo.ts`.

A contract change is a measured decision, not an exception. Build, run
`test:size` and `test:measure`, compare app/box MBR, group fees, and opcode
headroom, then decide whether the gain justifies the change. Before MainNet, a
new Registry + Vault bundle, new constants, and a new SDK build are the normal
path; a program hash change is a deployment step, not a veto.

- **Measure before and after.** Run `npm run build` in `projects/contracts`,
  record the approval/clear bytecode sizes, page count, app MBR, box MBR,
  affected group fees, and opcode headroom, and update `docs/limits.md` plus the
  affected docs in the same change set. `npm run test:size`, `test:measure`, and
  the LocalNet lane are the gates; the cap-scale heavy lane confirms the
  2¹⁹ − 1 boundary. The report commands are in
  [`docs/limits.md`](docs/limits.md#check-a-contract-change).
- **The size budget is pinned.** `npm run test:size` asserts the compiled bytes,
  pages, global schema, app MBR, and program hash in
  `test/utils/contract-budgets.ts`; it runs in the `compile-contracts` CI
  job after `npm run build`. Update the snapshot and `docs/limits.md` together.
  `npm run test:measure` reports the LocalNet group fees, takes, and
  `appBudgetConsumed` deltas against `test/utils/contract-opcodes.json`.
- **The product input bounds are pinned.** Goal, pledge, refund window, and
  registration deposit bounds live in [`docs/limits.md`](docs/limits.md) and the
  contracts. `raised` and `paidIn` have explicit uint64 overflow guards; there is
  no product cumulative-flow cap. Update `docs/limits.md` and the SDK/frontend
  constants with any change.
- **The claim-tree size is capped at 2¹⁹ − 1.** The worst-case refund path needs
  the full OpUp budget: the ABI router and guards consume part of the 700 base
  opcodes, and the SDK's zero-headroom fee bound funds the takes so groups never
  underpay. The boundary ladder in the integration suite proves the prelude
  leaves enough ops for the cap; if a contract change breaks that guard,
  re-measure and either adjust the guard or lower the cap; document the
  tradeoff. `MAX_TREE_SIZE` lives in
  `@kasakame/constants`; Campaign, ClaimsVault, Registry, and the SDK import it.
  The cap counts every appended position, including cancelled leaves. The
  heavy-tests workflow runs the cap-scale suites end to end; never run them
  locally in a normal change.
- **Call out creator-cost changes.** The campaign create cost is a product
  promise; the pinned MBR and fee values live in
  [`docs/limits.md`](docs/limits.md). If a change crosses a page boundary, adds a
  global/local slot, adds a box, adds an inner txn to create/register, or changes
  a group shape or fee, record the measured delta and the reason in the
  commit/PR. Accept the cost only when the gain justifies it; the decision is
  explicit, not automatic.
- **Any campaign program change changes the Registry `campaignProgramHash`.**
  Plan the new Registry + Vault bundle, update the deploy script, tests, docs,
  specs/SDK release, and deploy it. This is the normal deployment path, not a
  prohibition; old campaigns stay on the old bundle. The hash is
  `sha256(itob(approval.length) ‖ approval ‖ clear)`; the 8-byte length prefix
  binds the approval/clear split. The Campaign hash, Vault hash, sweep target,
  and refund window are fixed at Registry `create`; there is no in-place update
  or timelock. The vault is bound once and checked in `bindVault`.
- **Locked is not spent.** App/box MBR and the registration deposit are locked
  and recoverable; transaction fees are spent. [`docs/limits.md`](docs/limits.md)
  records which side funds each box and account balance.
- **Respect the no-surcharge page limit.** The pinned limit is in
  [`docs/limits.md`](docs/limits.md). Do not rely on the surcharge path unless the
  target network supports it and the cost is accepted.
- **Keep the vault and Registry funded.** New boxes increase their accounts'
  minimum balances. Check the group and resource limits in
  [`docs/limits.md`](docs/limits.md) when adding a call, box, or reference.

## Conventions

- **Consumers use the SDK vocabulary.** Compare error codes, types, skip reasons, and event names through the maps, types, and predicates exported by `@kasakame/sdk`. When a consumer needs a comparison the SDK does not express, add the symbol or predicate to the SDK. The consumer-source spec in `projects/sdk/spec/consumer-literals.spec.ts` fails on error-code literals in the frontend and CLI.
- **The shared utils package is repo-local.** `projects/utils` is private and
  never published; contracts and the SDK install it with a `file:../utils`
  dependency, and AlgoKit bootstrap discovers its `.algokit.toml`. The consumer
  `.npmrc` sets `install-links = true` so npm packs the package into the
  consumer's `node_modules` with its dependencies; re-run `npm install` after
  editing it. Its exports point at TypeScript sources, so there is no build step:
  run `npm run check-types`/`lint`/`format` in the package. Generic LocalNet
  helpers belong in `@kasakame/utils/testing`; contract-only helpers stay in
  `projects/contracts/test/utils`.
- **Import shared helpers from the shared package.** Use `@kasakame/utils` or
  `@kasakame/utils/testing` directly. A local `index.ts` exports only that
  package's own modules; it does not re-export another package. When two
  packages need the same helper, move it into `projects/utils` and import it
  from there. Published packages keep their runtime helpers local because
  `projects/utils` is private and never shipped.
- **The shared constants package has two entry points.** `@kasakame/constants`
  is the compiled runtime package; `@kasakame/constants/source` is the
  TypeScript source for the Puya contract compiler. Contracts import `/source`;
  SDK, CLI, frontend, and test helpers import the package name. Keep
  `projects/constants/src/index.ts` a single file with direct `export const`
  declarations: Puya does not support re-export declarations or `BigInt()` in
  that source. `dist` is committed: rebuild it with `src` and commit both in the
  same change; `check-constants` rebuilds and fails when the committed output
  drifts.
- **Comments carry one line of prose.** One line is enough. If it needs two,
  reconsider whether it is needed at all. Consecutive `//`/`#` comments and
  block comments stay on one line and at most 200 characters; JSDoc
  `@param`/`@returns` tags may stack. Run
  `node projects/utils/scripts/check-comments.ts` (or `npm run check:comments` in
  `projects/utils`); `--report` prints the per-area baseline. Generated output
  and commented-out config assignments (`# KEY=`) are skipped. Step narration
  (`Here we`, `Now we`, `First,`, `Step N`, `Let's`) is flagged; JSDoc,
  directives, and an exact allowlist for genuine labels are exempt.
- **Generated files are gitignored.** `smart_contracts/artifacts/` (compiled TEAL, specs,
  `*Client.ts`) and the SDK's `src/generated/` output (clients and contract error data) are build outputs - never edit or
  commit them. Rebuild instead (`npm run build` in `projects/contracts`; `npm run codegen` in
  `projects/sdk`). Two generated files are committed so consumers can verify them:
  `projects/constants/dist`, which file-dependency consumers install without a build step,
  and `projects/sdk/sdk-spec.yaml`, which `npm run spec:check` keeps current. Regenerate the
  SDK spec with `npm run spec:report`; never edit it by hand.
- **The frontend consumes the published SDK.** `projects/frontend` depends on
  the published `@kasakame/sdk`; check its `package.json` for the current range.
  To test unreleased contracts/SDK changes, build the SDK (`npm run build` in
  `projects/sdk`) and install it as a packed local copy
  (`npm install --no-save --install-links "file:../sdk"` in
  `projects/frontend`) - a plain `npm ci` restores the published package. CI
  installs the same copy only when the SDK or contracts changed; other frontend
  runs test the registry package. The CLI (`projects/cli`) consumes the same
  published package and follows the same packed-copy pattern for unreleased SDK
  changes.
- **The SDK builds against the published contracts package.** The
  `@kasakame/contracts` version in `projects/contracts/package.json` is installed and
  codegen reads `node_modules/@kasakame/contracts/dist/arc56`, then regenerates clients
  with the pinned generator. The version is exported as `SPECS_VERSION`.
  `SDK_SPECS=local` reads `projects/contracts/smart_contracts/artifacts` instead -
  contracts-changed CI lanes and local contract work use it. The `release-contracts`
  workflow publishes the `contracts-vX.Y.Z` GitHub release and the npm package from the
  same build. Never copy clients between projects.
- **Never commit secrets.** `.env` files are gitignored; mnemonics/API keys never go in code.
- **Env files are per network, never a shared `.env`.** Commands name their network
  explicitly (`.env.localnet` / `.env.testnet`; for example, `npm run dev:testnet`
  and `npm run seed:testnet`; `algokit project deploy <network>` maps to the matching command in
  `.algokit.toml`). The committed `.env.<network>.template` files document the shape, and
  `algokit project bootstrap all` creates the matching `.env.<network>` from them when missing -
  never a base `.env`, since Vite layers `.env` underneath `.env.<mode>`.
  Add `.env.mainnet` when MainNet is wired, using the same pattern.
- **Lint, format, and compiler rules** (ESLint, Prettier, and `tsconfig.json` options)
  are documented in [`docs/conventions.md`](docs/conventions.md).
- **Algorand TypeScript gotchas** (contracts use `@algorandfoundation/algorand-typescript`):
  - `assert` must be imported explicitly - it is not a global.
  - `GlobalState`/`BoxMap` class properties require the options object
    (for example, `BoxMap<Account, uint64>({ keyPrefix: 'p' })`).
  - Create-time methods use `@abimethod({ onCreate: 'require' })`.
  - Reading a `BoxMap` entry `.value` fails if the box is missing - use
    `.get({ default: 0 })` for first-write patterns.
  - ABI payment arguments are `gtxn.PaymentTxn`; asset-transfer arguments are
    `gtxn.AssetTransferTxn`; the escrow address is
    `Global.currentApplicationAddress`.
  - An asset id is stored in global state as a plain `uint64` (`GlobalState<uint64>`)
    and wrapped with `Asset(...)` where a reference type is needed.
  - Inner asset transactions (`itxn.assetTransfer`/`itxn.assetConfig`) and
    `op.AssetHolding.assetBalance` require the asset to be in the **outer call's
    foreign assets** - the frontend passes `assetReferences: [assetId]` (grouped
    gtxn transfers pool their own assets, so `refund(axfer)` needs none).
  - Destroy an ASA with `itxn.assetConfig({ configAsset, fee: Uint64(0) })` (no
    other fields) - only valid when the creator account holds the full supply.
  - **Box access needs declared references on the outer txn** (AVM): inner app
    calls that read/write another app's BoxMaps fail with "invalid Box
    reference" unless `boxReferences` lists the box names. Keep BoxMap keys
    derivable from ABI args so `populateAppCallResources` can fill them; names
    derived from inner-created ids (for example, a created asset id) can never be
    declared - avoid that keying.
  - Inner app calls use raw ARC-4 selectors (the emitted signatures flatten
    `Application`→`uint64`, `Account`→`address`) - compute them from the emitted
    ARC-56 and keep them in sync with a test. A readonly bool return arrives as
    the inner call's `lastLog`: the ARC-4 prefix `0x151f7c75` + `0x80`/`0x00`.
  - **User actions are top-level only.** `Campaign.create/pledge/cancelPledge/refund/claim/delete`,
    `Vault.create/credit/refund/settleOpen/finalize/releaseClaimed`, and
    `Registry.create/register/unregister` assert `Global.callerApplicationId == 0`.
    The campaign-driven vault methods (`payBack`, `payClaim`, `settle`, `notifyDelete`)
    and `Registry.isRegistered` stay inner-callable; do not add the guard there. The
    SDK replay depends on top-level pledges and payments.
  - **Cap-saturated campaigns fail early.** At `n == MAX_TREE_SIZE` with `raised < goal`,
    `Vault.settleOpen` settles before the deadline, and `Campaign.delete` plus
    `Registry.unregister` treat the campaign as failed-in-fact. The cap lives in
    `@kasakame/constants` and Campaign, ClaimsVault, Registry, and the SDK import
    it.
  - **Final-day goal protection.** `Campaign.cancelPledge` rejects a cancel in the final
    24 hours that would drop a campaign at or above its goal below the goal. Cancels
    that keep the goal, and cancels in an already-below-goal campaign, are allowed;
    `refund` is unaffected. A one-day campaign is entirely inside the window.
  - `app_global_get_ex` **fails on deleted apps** (not exists=false) - never
    make vault logic depend on reading a possibly-deleted campaign's state; use
    vault-local markers written by the campaign (for example, the `root`/`N`/`settledAt`
    fields `settle` writes into the campaign box) instead.
  - Box MBR: a box written by an app is charged to that app's account - the
    Registry app account must be platform-funded before `register()` can write
    its registration box.
  - A zero-amount asset transfer only opts a receiver in when sender == receiver
    (self-opt-in); one app cannot opt another account in on its behalf.
  - Reading a foreign app's global state works via
    `op.AppGlobal.getExUint64/getExBytes(app, key)`; foreign **box** reads have
    no opcode - derive lookups from caller-supplied ids verified against local
    mappings instead.
  - **Payment-consuming group order is load-bearing.** The payment must be the
    transaction immediately before `Campaign.pledge`; the matching `Vault.credit`
    must be immediately after the pledge and the group's final transaction, and
    the vault requires that pledge immediately before it. `Registry.register` must
    also be final. `Registry.unregister` must be immediately followed by the
    campaign's `delete()`, and the campaign's `delete()` requires that
    `unregister` immediately before it (when the campaign's vault has a Registry
    binding). The paired calls must be `NoOp`: a `ClearState` call runs the
    clear-state program instead of the method, so it can satisfy an app-id/selector
    check without executing the paired logic. The contracts reject other shapes; the
    positions stop one payment from backing several pledges, credits, or
    registrations, stop a pledge from being left uncredited, stop a credit without a
    pledge (donations), and make delisting and deletion one operation.
  - `Registry.unregister` requires the campaign creator. A registered campaign
    must exist and be settled (`Claimed`/`Failed`), pristine (`Open`,
    `raised == 0`), or failed-in-fact; an unregistered campaign is a no-op, so the
    same cleanup group also handles a registration that never landed. The
    campaign's `delete()` must be the immediately following transaction:
    unregister reads the state first, the delete then settles/releases the box.
    The campaign's side enforces the reverse (unregister immediately before), so
    a raw delete of an official campaign is rejected.
- **Keep docs aligned.** Whenever a change affects behavior, structure, commands, or
  conventions, update the relevant docs in the same change set:
  - `docs/` for technical details and design decisions
  - `README.md` for spec-level behavior, the status summary, and getting-started steps
  - `AGENTS.md` (this file) for commands, conventions, and agent-facing guidance
  If the change doesn't affect these, no doc update is needed.
- **Package READMEs are user-facing.** `projects/constants`, `projects/contracts`,
  `projects/sdk`, and `projects/cli` publish their READMEs to npm. Use the same
  shape in each: title and one-line description, `## Install` with the Node
  requirement and peer dependencies, package-specific usage, `## Documentation`
  links, and a `## License` footer with the same `MIT. See
  [LICENSE](.../projects/<package>/LICENSE).` wording. Repository status, work
  tracking, and contributor instructions belong in the root README or `docs/`.
- **Published package metadata matches.** Each published package declares
  `author`, `description`, `keywords`, `license`, `repository.directory`,
  `homepage`, `bugs`, `engines`, `publishConfig.access: public`, and a `files`
  allowlist; the LICENSE files are identical. The release workflows pack and
  smoke-test the tarballs.

## Testing

- Contracts: simulator tests for full behavioral coverage (every method × every branch),
  plus 100% coverage of `deploy/**` and the pure `scripts/**` helpers. `.algo.ts`
  gates lines/branches/functions; statements stay unthresholded for the Puya
  decorator.
- Contract cap scale: the cap-scale suites fill the maximum tree and run only in
  the separate `heavy-tests` workflow (scheduled and manual); do not run them
  locally.
- SDK: offline Vitest with 100% coverage plus the LocalNet send-path suite
  (`npm run test:integration`; see [`docs/testing.md`](docs/testing.md#sdk-localnet-integration)).
  `npm run spec:check` keeps the committed `sdk-spec.yaml` current and runs in CI.
- CLI: offline Vitest with 100% coverage plus the built-binary LocalNet suite
  (`npm run test:integration`; see [`docs/testing.md`](docs/testing.md#cli-localnet-integration)).
- Frontend: Vitest at 100% on all `src/**/*.{ts,tsx}`, including `Home`; the app
  shell, entry, Vite types, type-only network shapes, fixtures, and manual
  scripts are explicit exclusions.
- Backend: Vitest at 100% on `src/**/*.ts`; the listen entry, manual scripts,
  and fixtures are explicit exclusions.
- Constants: Vitest at 100% on `src/index.ts`, asserting the full export set and
  pinned values.
- Utils: Vitest at 100% on `program-hash.ts`, `testing/**`,
  `scripts/check-comments.ts`, and the pure work-tracking config/gh helpers;
  release tooling and live-project CLIs are explicit exclusions.
- Coverage policy: every package has `test` and `test:coverage`; each config
  names its included source and every exclusion with a one-line reason.
- Test naming: `*.spec.ts(x)` for offline/unit tests, `test/NN-*.test.ts` for
  LocalNet integration, `test/utils/` for fixtures. There is no 1:1 source/test
  rule; behavior and coverage decide.
- Tests use `@kasakame/constants` for protocol bounds and shared values,
  including the rejected `MAX + 1` / `MIN - 1` boundary cases. Name repeated
  non-obvious fixture values (app IDs, amounts); `no-magic-numbers` stays off in
  test globs because fixture tables are data.
- Test suites configure AlgoKit logging through `@kasakame/utils/testing` and
  stay silent by default. Use `KASAKAME_TEST_LOG=info|debug` (or
  `npm run test:integration:logs`) when diagnosing a failure; don't leave
  `console.log` calls in tests (the cap-scale progress heartbeat is the
  exception).
- Add or update tests in the same change set as the code they cover.

## Definition of done

A ticket is done when its acceptance criteria are met and the PR that links it
is merged. The `gh issue develop` branch closes the issue on merge; close it
manually only if it is still open. Before opening the PR, run the checks from
[Commands](#commands) in order - format, lint, check-types, then the relevant test
suite - and fix everything until green. Don't skip a step because the change
"looks small."

For contract changes, also run `npm run build` in `projects/contracts`, record the
size/page/MBR/fee deltas, and update [`docs/limits.md`](docs/limits.md) (see
[Contract size, storage, and fees](#contract-size-storage-and-fees)).

## Commits & pull requests

- **Never commit or push automatically** unless asked; always propose a commit message first.
- **Branch naming:** `type/issue-number-slug`, for example `feat/42-backer-banner`.
  Use the commit type as the prefix and the issue number after it.
- Follow **Conventional Commits**: `<type>(<scope>): <description>`
  - Types: `feat`, `fix`, `docs`, `refactor`, `test`, `build`, `ci`, `chore`, `perf`, `style`
  - Scopes: `contracts`, `frontend`, `sdk`, `cli`, `backend`, `ci`, `infra`, `docs`,
    `maintenance` (the components). Omit the scope when a change spans several.
  - Description is imperative and ≤ 72 chars.
  - No body unless needed; when present, explain the "why" as a short bullet list.
  - Example: `feat(contracts): add pledge escrow contract`.
- **Pull requests** use the template in [`.github/pull_request_template.md`](.github/pull_request_template.md):
  - The title is the change name in Conventional Commit form.
  - List the issue in the **Related issue** section, for example #123. A
    `gh issue develop` branch links the PR and closes the issue on merge; do not
    add a `Closes`/`Fixes` keyword in that case. Close it after merge only if it
    is still open.
  - One issue per PR; squash merge. Do not merge a PR without explicit approval.
  - The `main` ruleset requires a PR and the `Gate` check; never push to `main`
    directly.

## Work tracking

Work is tracked in the [KasaKame project](https://github.com/orgs/kasakame/projects/1).
The project README is the source of truth for the hierarchy, field definitions,
views, and read recipes. Read it with:

```bash
gh project view 1 --owner kasakame --format json --jq .readme
```

The creation workflow, automation, verification, and maintenance commands live
in [`docs/work-tracking.md`](docs/work-tracking.md).

Create every ticket and epic with the script:

```bash
node projects/utils/work-tracking/create-issue.ts --type Task --parent 52 --priority P2 --effort Medium --title "..." --body-file /tmp/body.md
```

The script validates the parent, derives `Component`, sets `Priority` and
`Effort`, adds the issue to the project, and verifies it. Do not create issues
with raw `gh issue create`.

Write references in an issue or PR body as links: bare #123 for an issue or PR,
and a full GitHub URL for a file with the path as the text. Backticks make a
reference inert.

```markdown
## Links

- #123 - related decision
- [docs/sdk.md](https://github.com/kasakame/kasakame/blob/main/docs/sdk.md)
```

- Every ticket belongs to an epic; every epic belongs to a component. A ticket
  never sits under another ticket.
- Stable project and field IDs live in `projects/utils/work-tracking/config.json`;
  run `node projects/utils/work-tracking/show-work-tracking.ts` to validate the
  config and list the current epics.
- The `work-tracking` workflow runs `check-issue` to fill a missing `Component`
  and flag missing `Priority` or `Effort` with `needs-triage`, and
  `epic-automation` to keep the parent epic `Status` in sync. The epic job needs
  the `PROJECT_TOKEN` secret; see [`docs/work-tracking.md`](docs/work-tracking.md).
- Create issues only for changes that need a PR. Project metadata edits are done
  directly.
- Before opening a PR, confirm the linked issue has a type, parent, matching
  `Component`, `Priority`, and `Effort`, and sync the epic status. The PR
  template repeats this check.
- Use the Epic and Component forms for those issue types; do not create them as
  Task and retype.
- Milestones: use the current release milestone from the project; do not create
  one per package unless a package ships alone. Product design and open questions
  live in [`docs/design.md`](docs/design.md).

## References

Official Algorand docs - consult these (and cite them in `docs/`) instead of
working from memory on protocol details:

- [Applications](https://dev.algorand.co/concepts/smart-contracts/apps/) - app
  lifecycle, `DeleteApplication`, inner transactions.
- [Box Storage](https://dev.algorand.co/concepts/smart-contracts/storage/box/) -
  box MBR, box deletion, app-deletion caveats.
- [Inner Transactions](https://dev.algorand.co/concepts/smart-contracts/inner-txn/) -
  app-account payments and inner-txn fees.
- [Protocol parameters](https://dev.algorand.co/concepts/protocol/protocol-parameters/) -
  program size/pages, opcode budget, app args, box and state limits.
- [Smart contract costs & constraints](https://dev.algorand.co/concepts/smart-contracts/costs-constraints/) -
  MBR formulas, program size, fees.
- [Fees](https://dev.algorand.co/concepts/transactions/fees/) - minimum fee,
  larger-transaction surcharge, fee pooling.
- [AVM](https://dev.algorand.co/concepts/smart-contracts/avm/) - execution model,
  resource availability, stack and program limits.
- [Ledger parameters](https://specs.algorand.co/ledger/ledger-parameters) - exact
  consensus values (`MaxAppTotalProgramLen`, `MaxExtraAppProgramPages`, MBR
  parameters, box limits).
- [Transaction Types](https://dev.algorand.co/concepts/transactions/types/) -
  payment `close`, application call transaction kinds.
- [Indexer REST API](https://dev.algorand.co/reference/rest-api/indexer/) -
  application `deleted` / `deleted-at-round`, `include-all`, box lookup.
- [Algorand TypeScript](https://dev.algorand.co/get-started/algokit/) - AlgoKit and
  `algorand-typescript` entry points.

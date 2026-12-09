# CI

This page describes the GitHub Actions setup: a consolidated
[`build-and-test`](../.github/workflows/build-and-test.yml) workflow with one
verification job per project plus repo-wide workflow, shell, Markdown,
dependency, and comment checks,
the [`work-tracking`](../.github/workflows/work-tracking.yml) workflow, the
separate scheduled/manual
[`heavy-tests`](../.github/workflows/heavy-tests.yml) workflow, and the manual
[`release-contracts`](../.github/workflows/release-contracts.yml),
[`release-constants`](../.github/workflows/release-constants.yml),
[`release-sdk`](../.github/workflows/release-sdk.yml), and
[`release-cli`](../.github/workflows/release-cli.yml) releases - plus the
reasoning behind the splits.

## Principles

- **Build once, share the output.** The compiled contract artifacts (TEAL +
  ARC specs) are gitignored and regenerable. A `contracts_chain`, `utils_core`,
  `constants`, or `oracle` change triggers `compile-contracts`, which compiles
  them once and uploads `contracts-artifacts`; `contracts_deploy` also runs it
  so the deploy smoke has the same-run artifacts. `build-sdk`,
  `integration-test-contracts`, and
  `integration-test-cli` download it
  instead of recompiling. When `contracts_chain`, `sdk_chain`, `utils_core`, or
  `constants` changed, `build-sdk` runs codegen once, compiles the
  package once, and uploads both `sdk-generated` (the generated clients) and
  `sdk-dist` (the compiled package). The SDK verification job downloads
  `sdk-generated` instead of regenerating clients; the frontend and CLI
  download `sdk-dist` instead of each rebuilding the SDK; the SDK LocalNet
  integration job also downloads `sdk-generated` so it tests the same clients.
  A `workspace`-only run skips the producer, so SDK verification regenerates
  the clients from the pinned release itself. The SDK never copies generated
  clients between projects: it regenerates them from the ARC-56 specs, from the
  downloaded artifacts (`SDK_SPECS=local`) in runs where `compile-contracts`
  produced artifacts and from
  the pinned release otherwise.
- **Setup lives in composite actions.** `.github/actions/setup-node-project`
  installs Node 24 with the project's npm cache, and
  `.github/actions/setup-algokit` installs the pinned AlgoKit CLI, restores its
  `~/.local` cache, and optionally starts LocalNet. Every workflow calls them,
  so a Node or AlgoKit bump edits one file. The actions run inside the caller's
  job, so the job graph, runner, and logs stay the same.
- **The compiled footprint is gated.** `compile-contracts` runs
  `npm run test:size` after `npm run build`, so a byte, page, or schema change
  fails unless `test/utils/contract-budgets.ts` and `docs/limits.md` are
  updated. `check-contracts` does not build artifacts, so the size test is
  excluded from `npm test` and `test:coverage`.
- **The constants build is committed.** `projects/constants/dist` is tracked so
  `file:` consumers install it without a per-job build. `check-constants`
  rebuilds it and fails when the committed output drifts from `src`.
- **Split by prerequisite, not by phase.** Each project has one verification
  job that runs format, lint, type-check, and tests in order; a failed check
  does not stop the remaining checks, so one run reports them all. Contract
  compilation and SDK packaging are separate producer jobs only because other
  jobs consume their artifacts; `integration-test-contracts`,
  `integration-test-sdk`, and `integration-test-cli` add Docker for LocalNet. Keeping those in separate
  jobs (not separate workflows) keeps feedback fast and failures attributable
  to the right lane.
- **Change detection, not matrices.** One `changes` job runs
  [`dorny/paths-filter`](https://github.com/dorny/paths-filter) and decides
  what every other job runs against. Each filter is a lane input: the project
  filters (contracts, SDK, frontend, CLI, backend, `utils`, `utils_core`,
  `constants`), the chain filters (`contracts_chain`, `sdk_chain`, `cli_chain`),
  `contracts_deploy` (the operator deploy path), `ci` (workflows/scripts),
  `oracle` (the contract/SDK test oracle), `markdown`,
  `shell`, and `workspace`. Unknown root paths land in `workspace`, which fails
  open to the verification lanes but never sets a chain or deploy filter:
  `compile-contracts` and the LocalNet lanes run only for a chain,
  `contracts_deploy`, `utils_core`, `constants`, or the oracle, and
  `check-contracts` runs for any contracts change, `utils_core`, `constants`,
  the oracle, or workspace changes. Markdown, shell, and
  workflow files run `repo-lint`; `comment-lint` runs on every change. Docs
  images, licenses, and inert root files run no project lane.
  `.prettierrc.json` is part of `workspace`, so formatting-config changes are
  not a special filter; `workspace` still runs `check-utils` and
  `check-constants` so a rule change cannot leave their formatting drift
  untested.
- **The trigger policy is centralized.** `changes` publishes derived `run_*`
  outputs (`run_repo_lint`, `run_compile_contracts`, `run_check_contracts`,
  `run_build_sdk`, `run_check_sdk`, `run_check_frontend`, `run_check_cli`,
  `run_check_backend`, `run_check_utils`, `run_check_constants`,
  `run_contracts_suite`, `run_contracts_integration`, `run_sdk_integration`,
  `run_cli_integration`, `run_dependency_review`).
  The producer and LocalNet outputs read the chain and deploy filters; the
  `check_*` outputs read the broad project filters, so offline specs and tooling
  still run their verification job. Every job reads one boolean, so the trigger
  rules live in one place instead of repeated `if` expressions.
  Separate jobs (no matrix) keep the conditional presence and the status-check
  names stable.
- **The frontend and CLI resolve the SDK by what changed.** A frontend-only,
  CLI-only, or workspace-only change installs the published `@kasakame/sdk`, so
  routine work exercises what users install; an SDK or contracts change
  downloads the same-run `sdk-dist` built by `build-sdk` and installs that copy
  instead (see below). SDK verification consumes the same-run `sdk-generated`.
  The frontend and CLI build against the same SDK choice. The backend runs as
  its own job (it needs a Postgres service, so it doesn't fit the pure-Node
  jobs) and is independent of contracts, SDK, frontend, and CLI.
- **CI calls the per-project npm scripts directly** (`npm run lint`, …), not
  `algokit project run`. The algokit wrapper is a local convenience and runs
  projects sequentially.
- **Repo checks cover workflows, shell scripts, Markdown, and its code blocks.**
  The `repo-lint` job runs actionlint for `.github/**`, the runner's preinstalled
  ShellCheck over every tracked `.sh`/`.bash` file via `git ls-files`
  (`shellcheck -x` follows sourced files), markdownlint, and `@eslint/markdown`
  over the TypeScript/JavaScript fenced blocks in `docs/` and the READMEs. Each
  step is conditional on its filter and independent, so one failure does not
  hide the others. Workflow files are checked by actionlint; the multi-line AlgoKit and
  local-SDK install blocks live in `.github/scripts/*.sh` and are checked by
  ShellCheck.
- **Workflow security is checked.** `repo-lint` runs zizmor over the workflows,
  composite actions, and Dependabot config using the policy in
  [`zizmor.yml`](../zizmor.yml). Every checkout sets
  `persist-credentials: false`, so an uploaded artifact cannot carry the
  repository token. The `dependency-review` job fails a pull request that adds a
  high-severity runtime vulnerability, and Dependabot waits seven days before
  proposing a new release.
- **Run once per change.** The workflow triggers on `pull_request` (any branch)
  and on `push` to `main` only - a same-repo branch would otherwise fire both
  `push` and `pull_request` events and run everything twice. Superseded PR runs
  are cancelled; `main` runs finish. Manual `workflow_dispatch` skips change
  detection and forces the full graph for debugging. Every `build-and-test` job
  has a `timeout-minutes` bound.

## Job graph

```mermaid
flowchart TD
    changes["Detect changes<br/>(changed paths)"]
    comments["Lint comments<br/>(one-line prose rule)"]
    repo["Lint repo<br/>(workflows / shell / markdown / security)"]
    deps["Review dependencies<br/>(manifest or lockfile)"]
    buildc["Compile contracts<br/>(TEAL + specs + clients)"]
    contracts["Check contracts<br/>(format/lint/types/tests)"]
    buildsdk["Build SDK package<br/>(codegen + tsc)"]
    sdk["Check SDK<br/>(format/lint/types/tests/spec)"]
    frontend["Check frontend<br/>(checks + bundle)"]
    cli["Check CLI<br/>(checks + build)"]
    backend["Check backend<br/>(checks + Postgres)"]
    utils["Check utils<br/>(format/lint/types/coverage)"]
    constants["Check constants<br/>(build/format/lint/types/coverage)"]
    integrationcontracts["Contracts LocalNet integration<br/>(contracts_chain, contracts_deploy, utils_core, constants, or oracle)"]
    integrationsdk["SDK LocalNet integration<br/>(sdk_chain, contracts_chain, utils_core, or constants)"]
    integrationcli["CLI LocalNet integration<br/>(cli_chain, sdk_chain, contracts_chain, utils_core, or constants)"]
    gate["Gate<br/>(single required check)"]

    changes --> repo
    changes --> deps
    comments --> gate
    changes --> buildc
    changes --> contracts
    changes --> buildsdk
    changes --> sdk
    changes --> frontend
    changes --> cli
    changes --> backend
    changes --> utils
    changes --> constants
    changes --> integrationcontracts
    changes --> integrationsdk
    changes --> integrationcli
    changes --> gate
    buildc -->|"contracts artifacts"| buildsdk
    buildc -->|"contracts artifacts"| integrationcontracts
    buildc -->|"contracts artifacts"| integrationcli
    contracts -->|"verification finished"| integrationcontracts
    buildsdk -->|"sdk-generated"| sdk
    buildsdk -->|"sdk-generated"| integrationsdk
    buildsdk -->|"sdk-dist"| frontend
    buildsdk -->|"sdk-dist"| cli
    buildsdk -->|"sdk-dist"| integrationcli
    repo --> gate
    deps --> gate
    buildc --> gate
    contracts --> gate
    buildsdk --> gate
    sdk --> gate
    frontend --> gate
    cli --> gate
    backend --> gate
    utils --> gate
    constants --> gate
    integrationcontracts --> gate
    integrationsdk --> gate
    integrationcli --> gate
```

## What each job needs

| Job | Runs when | Node.js | AlgoKit CLI | Docker | Artifacts it consumes |
| --- | --- | --- | --- | --- | --- |
| `changes` | always | - | - | - | - |
| `comment-lint` | always | ✅ | - | - | - |
| `repo-lint` | `ci`, `shell`, or `markdown` changed | ✅ | - | ✅ (actionlint image) | - |
| `dependency-review` | PR changes a `package.json` or `package-lock.json` | - | - | - | - |
| `compile-contracts` | `contracts_chain`, `contracts_deploy`, `utils_core`, `constants`, or `oracle` changed | ✅ | ✅ | - | - (produces `contracts-artifacts`) |
| `check-contracts` | contracts, `utils_core`, `constants`, `oracle`, or `workspace` changed | ✅ | - | - | - |
| `build-sdk` | `sdk_chain`, `contracts_chain`, `utils_core`, or `constants` changed | ✅ | - | - | `contracts-artifacts` when `compile-contracts` ran; produces `sdk-generated` + `sdk-dist` |
| `check-sdk` | contracts, SDK, `utils_core`, `constants`, `oracle`, or `workspace` changed | ✅ | - | - | `sdk-generated` when the producer ran; regenerates from the pinned release otherwise |
| `check-frontend` | contracts, SDK, `constants`, frontend, or `workspace` changed | ✅ | - | - | `sdk-dist` when `run_build_sdk` ran; published package otherwise |
| `check-cli` | contracts, SDK, `constants`, CLI, or `workspace` changed | ✅ | - | - | `sdk-dist` when `run_build_sdk` ran; published package otherwise |
| `check-backend` | backend or `workspace` changed | ✅ | - | ✅ (Postgres service) | - |
| `check-utils` | `utils`, `constants`, or `workspace` changed | ✅ | - | - | - |
| `check-constants` | `constants` or `workspace` changed | ✅ | - | - | - |
| `integration-test-contracts` | `contracts_chain`, `contracts_deploy`, `utils_core`, `constants`, or `oracle` changed | ✅ | ✅ | ✅ (algod + indexer) | `contracts-artifacts` |
| `integration-test-sdk` | `sdk_chain`, `contracts_chain`, `utils_core`, or `constants` changed | ✅ | ✅ | ✅ (algod + indexer) | `sdk-generated` |
| `integration-test-cli` | `cli_chain`, `sdk_chain`, `contracts_chain`, `utils_core`, or `constants` changed | ✅ | ✅ | ✅ (algod + indexer) | `sdk-dist` when built; `contracts-artifacts` when the contract chain changed |
| `heavy-tests` (own workflow) | daily schedule or manual | ✅ | ✅ | ✅ (algod only) | - (builds its own artifacts) |
| `work-tracking` (own workflow) | issue events or manual | ✅ | - | - | - |
| `gate` | always | ✅ (runner only) | - | - | - |
| `release-contracts` (own workflow) | manual | ✅ | ✅ | - | - |
| `release-constants` (own workflow) | manual | ✅ | - | - | - |
| `release-sdk` (own workflow) | manual | ✅ | - | - | - |
| `release-cli` (own workflow) | manual | ✅ | - | - | - |

`repo-lint` also installs the pinned zizmor with pipx; it needs no extra
permission and no token. Key point: **format/lint/type-check, unit-test,
markdown, shell, and comment lint need no AlgoKit install**. `eslint`, `prettier`, `tsc`, `vitest`,
`markdownlint-cli2`, and `shellcheck` are standalone tools; the comment check
runs on Node's TypeScript stripping. `actionlint` is the one repo-lint step that
uses a container. The contracts verification job does not build anything: the
offline contract suite runs the contract source directly, and only
`compile-contracts` compiles. `build-sdk` runs codegen against the same-run
artifacts or the pinned release; SDK verification consumes the resulting clients,
and the frontend and CLI install the published SDK or the packed `sdk-dist` copy -
see below. The backend lane is the exception: its suite runs against a throwaway
Postgres service (static checks first, then migrations, tests, and the build).

Verification jobs run format → lint → type-check → tests → build (where a build
belongs to the job). A failed check does not stop the remaining checks: the job
still fails, but the log reports all of them together. Producer jobs
(`compile-contracts`, `build-sdk`) fail fast because there is no artifact to share
after a failure.

## Why the SDK build needs same-run contract artifacts

The SDK's write path imports the generated clients (`src/generated/*`,
gitignored), which `scripts/codegen.ts` regenerates from ARC-56 specs with the
pinned `@algorandfoundation/algokit-client-generator`. By default codegen
reads the installed `@kasakame/contracts` package
(`node_modules/@kasakame/contracts/dist/arc56`); `SDK_SPECS=local` reads
`projects/contracts/smart_contracts/artifacts` instead. When
`compile-contracts` ran `build-sdk` downloads `contracts-artifacts` and runs
codegen with `SDK_SPECS=local`, so the generated clients, the type-check, the
tests, and the built SDK all resolve against the change set's contracts;
otherwise it installs `@kasakame/contracts` at the version in
`projects/contracts/package.json` and uses the released package. `build-sdk`
uploads the generated clients as `sdk-generated`, which SDK verification
downloads instead of regenerating them. Codegen never builds the contracts:
local mode fails with instructions if the artifacts are absent.

## How the frontend and CLI jobs resolve the SDK

The committed frontend and CLI dependency is `"@kasakame/sdk": "^0.3.0"` (see
[`sdk.md`](sdk.md)). On a frontend-only, CLI-only, or workspace-only change those
lanes install it from the registry with `npm ci`, so routine work exercises
exactly what users install.

When `sdk_chain` or `contracts_chain` changed, `build-sdk` runs codegen and
builds the SDK package once (`npm ci` + `npm run build` in `projects/sdk`;
codegen uses the same-run artifacts when the contract chain changed, the pinned
release otherwise),
uploads `sdk-generated` and `sdk-dist`, and the frontend and CLI lanes download
`sdk-dist` and install it as a packed copy:

```sh
npm install --no-save --install-links "file:../sdk"
```

`--install-links` packs the SDK directory and installs it like a tarball (same
shape as the published package) instead of symlinking it; `--no-save` leaves
`package.json`/`package-lock.json` untouched. A plain `npm ci` afterwards
restores the published package. Local contract/SDK work uses the same command
(build the SDK first), so there is nothing to revert.

The `check-frontend` job bundles against the same SDK choice: published for
frontend-only, CLI-only, or workspace-only changes, the same-run `sdk-dist` for
SDK chain/contract chain changes. `check-cli` type-checks and builds against that same
choice, and `integration-test-cli` runs the binary against it. `check-sdk`
downloads `sdk-generated` from the producer; when the producer is skipped
(`workspace`-only changes), it regenerates from the pinned release.

## Workflow: build-and-test

Implemented at `.github/workflows/build-and-test.yml`. Seventeen jobs. `changes`
runs `dorny/paths-filter@v4.0.3`: PRs use the changed-files API (hence
`pull-requests: read`), and pushes to `main` diff against the previous commit
on the branch (`github.ref` as the base on pushes). Manual dispatch skips
change detection and forces every `run_*` output, so it executes the full
graph. The workflow defaults to
`permissions: contents: read`; `changes` adds `pull-requests: read` for the PR
changed-files API. No job needs repository write access. Licenses are excluded
from every filter; Markdown files, `.markdownlint-cli2.jsonc`, and the docs
lint config only set `markdown`. It exposes the filter outputs plus derived
trigger outputs:

- `contracts`, `sdk`, `frontend`, `cli`, `backend`, `utils`, `utils_core`,
  `constants` - the project path itself, no folding. A contracts change does not
  set `sdk`, `frontend`, `cli`, `utils`, `utils_core`, or `constants`; the derived outputs OR
  the inputs they need. `utils` keeps the whole package for `check-utils`;
  `utils_core` is the surface consumers import: `package.json` (exports, `files`,
  and dependencies), `program-hash.ts` (the `.` entry), and `testing/**` (the
  `./testing` entry). `check-utils` runs the private helper package's format,
  lint, type-check, coverage, and the work-tracking scripts' `--help` smoke
  checks; `check-constants` rebuilds the public constants package, runs its
  coverage gate, and fails when the committed `dist` drifts. Changes to
  `utils_core` or `constants` re-run the contract and SDK checks that consume
  them; `release/` and `smoke/` changes run only `check-utils`.
- `dependencies` - `**/package.json` and `**/package-lock.json`; the manifest
  and lockfile changes the dependency review reads.
- `contracts_chain` - what the compiled artifacts and the contract LocalNet
  suites read: `smart_contracts/**` source (offline specs excluded), `test/**`
  fixtures and suites, the package manifest and lockfile, `tsconfig*.json`, and
  the vitest config and setup. `test/formulas.spec.ts` is offline and excluded.
- `contracts_deploy` - `projects/contracts/deploy/**`, the operator deploy path.
  It feeds `compile-contracts` as the artifact producer and
  `integration-test-contracts` as the deploy smoke; the SDK and CLI lanes ignore
  it.
- `sdk_chain` - what the SDK package and clients read: `src/**` (specs, vectors,
  and `test-fixtures.ts` excluded), `test/**`, `scripts/**`, the package manifest
  and lockfile, `tsconfig*.json`, and the vitest config and setup.
- `cli_chain` - what the CLI package and LocalNet suite read: `src/**` (specs and
  `test-fixtures.ts` excluded), `test/**`, the package manifest and lockfile,
  `tsconfig*.json`, and the vitest config and setup.
- `ci` - `.github/**` (workflows, composite actions, and release scripts) and
  `zizmor.yml`.
- `oracle` - `docs/claim-tree-protocol-reference.py`, the contract/SDK test
  oracle. `check-sdk` regenerates the committed claim-tree vectors from it and
  fails on drift, and the contract LocalNet suites call it through
  `test/utils/oracle.ts`, so an oracle-only change runs `compile-contracts` and
  `integration-test-contracts` as well.
- `markdown` - `**/*.md`, `.markdownlint-cli2.jsonc`, and
  `projects/utils/eslint.markdown.config.mjs`.
- `shell` - tracked shell scripts: `**/*.sh` and `**/*.bash`.
- `workspace` - any other non-inert root path outside the seven projects (root
  config, `.prettierrc.json`, a new project). It fails open to the verification
  lanes but never sets a chain filter: `compile-contracts` and the LocalNet
  lanes run only for a chain, `utils_core`, `constants`, or the oracle. Markdown,
  shell scripts, docs images, licenses, and inert root files are excluded from
  it.
- `run_repo_lint` - `ci || shell || markdown`; the `ci`, `shell`, and
  `markdown` outputs are true on a manual dispatch.
- `run_compile_contracts` - `contracts_chain || contracts_deploy || utils_core || constants || oracle`.
- `run_check_contracts` - `contracts || utils_core || constants || oracle || workspace`.
- `run_build_sdk` - `contracts_chain || sdk_chain || utils_core || constants`; the frontend and CLI lanes
  also use it to choose the packed local SDK instead of the published package.
- `run_check_sdk` - `contracts || sdk || utils_core || constants || oracle || workspace`.
- `run_check_frontend` - `contracts || sdk || constants || frontend || workspace`.
- `run_check_cli` - `contracts || sdk || constants || cli || workspace`.
- `run_check_backend` - `backend || workspace`.
- `run_check_utils` - `utils || constants || workspace`.
- `run_check_constants` - `constants || workspace`.
- `run_contracts_suite` - `contracts_chain || utils_core || constants || oracle`;
  runs the full `test/00`-`08` suite.
- `run_contracts_integration` - `contracts_chain || contracts_deploy ||
  utils_core || constants || oracle`; the job runs the full suite when
  `run_contracts_suite` is true and the deploy smoke alone otherwise.
- `run_sdk_integration` - `sdk_chain || contracts_chain || utils_core || constants`.
- `run_cli_integration` - `cli_chain || sdk_chain || contracts_chain || utils_core || constants`.
- `run_dependency_review` - `github.event_name == 'pull_request' && dependencies`.

Every other `run_*` output is true on a manual `workflow_dispatch`.

- **`changes`** - checkout with `fetch-depth: 0`, the paths-filter action, and
  the outputs; no Node setup, seconds of work.
- **`comment-lint`** - runs on every change with Node 24 type stripping and no
  install. Runs the scanner self-test, then fails when a tracked source or
  config file carries more than one line of comment prose or a line over 200
  characters; JSDoc `@param`/`@returns` tags may stack.
- **`repo-lint`** - runs when `run_repo_lint` is true. Runs actionlint in the
  `rhysd/actionlint:1.7.12` container (which bundles ShellCheck for workflow
  `run:` blocks), zizmor with the [`zizmor.yml`](../zizmor.yml) policy over the
  workflows, composite actions, and Dependabot config, the runner's
  preinstalled ShellCheck over every tracked `.sh`/`.bash` file via
  `git ls-files`, `npx --yes markdownlint-cli2@0.23.2` over every `*.md` file,
  and `npm run lint:docs --prefix projects/utils` over the fenced code blocks.
  The steps are independent, so one failure does not hide the others.
- **`dependency-review`** - runs on a pull request that changes a
  `package.json` or `package-lock.json`. `actions/dependency-review-action`
  reads the dependency diff and fails on high-severity runtime vulnerabilities.
  It posts no PR comment and needs only `contents: read`; `push` and manual
  dispatches skip it.
- **`compile-contracts`** - runs when `run_compile_contracts` is true. Installs Node + AlgoKit,
  compiles the contracts (`npm run build` → TEAL + ARC-56 specs and generated
  clients), and uploads `contracts-artifacts` with `overwrite: true` and 7-day
  retention.
- **`check-contracts`** - runs when `run_check_contracts` is true (contracts,
  `utils_core`, oracle, or workspace). Pure Node: format, lint, type-check, and
  `npm run test:coverage`. The offline suite runs the contract source, deploy
  helpers, and pure scripts directly, so it never needs the compiled artifacts.
  A failed check does not stop the rest.
- **`build-sdk`** - runs when `run_build_sdk` is true (`sdk_chain`,
  `contracts_chain`, `utils_core`, or constants changed). Downloads
  `contracts-artifacts` when the contract chain changed, installs
  the SDK dependencies, builds the package (`npm run build` → codegen + tsc),
  and uploads `sdk-generated` and `sdk-dist` (7-day retention).
- **`check-sdk`** - runs when `run_check_sdk` is true (contracts, SDK,
  `utils_core`, oracle, or workspace). Downloads `sdk-generated` when `build-sdk` ran; when
  the producer was skipped (`workspace`-only changes), regenerates the clients
  from the pinned release. Then format, lint, type-check, `npm run spec:check`, and
  `npm run test:coverage`. `spec:check` fails when `sdk-spec.yaml` differs from the
  generated output. It does not download `contracts-artifacts` directly. It also regenerates
  `src/claim-tree/claim-tree.vectors.ts` from the Python oracle, formats it, and fails with
  `git diff --exit-code` when the committed vectors are stale.
- **`check-frontend`** - runs when `run_check_frontend` is true (contracts, SDK,
  frontend, or workspace). Installs the published SDK with `npm ci`, or the
  same-run `sdk-dist` as a packed copy when `run_build_sdk` is true, then format,
  lint, type-check, `npm run test:coverage`, and `npx vite build`. The bundle
  gate is in this job, after the tests.
- **`check-cli`** - runs when `run_check_cli` is true (contracts, SDK, CLI, or
  workspace). Installs the published SDK with `npm ci`, or the same-run
  `sdk-dist` as a packed copy when `run_build_sdk` is true, then format, lint,
  type-check, `npm run test:coverage`, and `npm run build`. The suite mocks the
  WalletConnect transport, so CI never contacts the bridge. See
  [`cli.md`](cli.md) and the [CLI tests](testing.md#cli-tests).
- **`check-backend`** - runs when `run_check_backend` is true (backend or
  workspace): starts a Postgres service, runs format, lint, and type-check, then
  migrations, `npm run test:coverage`, and `npm run build`. It is independent of
  contracts/SDK/frontend/CLI.
- **`check-utils`** - runs when `run_check_utils` is true (`utils`, `constants`,
  or workspace): installs the private package, then format, lint, type-check,
  and `npm run test:coverage`. It produces no artifact and publishes nothing.
- **`integration-test-contracts`** - runs when
  `run_contracts_integration` is true and waits for
  `compile-contracts` (the artifact) and `check-contracts` (verification). It
  runs even if contract verification failed, so a lint/test failure still
  reports the LocalNet result: downloads `contracts-artifacts` and starts
  LocalNet. When `run_contracts_suite` is true it runs the compiled TEAL against
  a live algod (files `00`-`08`: the normal, scale, boundary, and
  randomized-sequence suites, plus the `deploy:localnet` smoke). A deploy-only
  change runs `npm run test:deploy:localnet` (the `01` file) alone.
- **`integration-test-sdk`** - runs when `run_sdk_integration` is true and
  `build-sdk` succeeded. It installs the SDK dependencies, downloads
  `sdk-generated`, starts LocalNet, and runs the SDK send-path suite (files
  `00`-`11`). It is independent of the contract LocalNet lane.
- **`integration-test-cli`** - runs when `run_cli_integration` is true and
  `build-sdk` succeeded (or was skipped). It installs the CLI dependencies,
  downloads `sdk-dist` when `build-sdk` ran and `contracts-artifacts` when the
  contract chain changed, starts LocalNet, and runs the CLI binary suite under
  `projects/cli/test/`. `CLI_SPECS=local` selects the same-run contract
  artifacts; otherwise the lane deploys the published contracts package.
- **`gate`** - depends on all of the above and passes when every job is
  `success` or `skipped`; it fails on `failure`/`cancelled`. Branch protection
  requires only this check, so skipped jobs don't block a merge.

Every job that needs Node or AlgoKit calls `setup-node-project` or
`setup-algokit`; the actions keep the runner, check names, and step order
unchanged.

Verification jobs order the checks format → lint → type-check → tests → build,
and a failed check does not stop the later ones. The step conditions use
`!cancelled()` instead of the implicit `success()` gate, so a failed
format/lint/type-check still runs the tests and the bundle. The job still fails,
but one run reports all failures. `compile-contracts` and `build-sdk` fail fast
because there is no artifact to share after a failure.

`npm run format` runs Prettier in `--check` mode, so style drift fails the build
without modifying files.

## Workflow: work-tracking (separate file)

Implemented at `.github/workflows/work-tracking.yml`. The workflow has two jobs:
`check-issue` keeps issue metadata aligned with the hierarchy, and
`epic-automation` keeps the parent epic `Status` in sync with its children. It
runs when an issue is opened, reopened, closed, retyped, or has a field added or
removed.

`check-issue` runs `projects/utils/work-tracking/check-issue.ts` with the
workflow token. It fills `Component` from the parent chain and adds the
`needs-triage` label when the type, parent, `Component`, `Priority`, or `Effort`
is missing. It removes the label when the metadata is complete, and skips closed
issues and `Component` issues.

`epic-automation` runs `projects/utils/work-tracking/epic-automation.ts`. It
sets the parent epic to `In Progress` or `Done` and reopens a completed epic
while it still has open children. Project mutations use the `PROJECT_TOKEN`
secret, a fine-grained PAT with Organization Projects read and write plus Issues
read; `GITHUB_TOKEN` cannot access Projects. The job uses `GITHUB_TOKEN` to
reopen the epic. The project's built-in `Auto-close issue` workflow closes the
epic when the job sets `Done`, and `Item closed` sets `Status` to `Done` when an
issue closes; keep both enabled.

A field update emits one event per field, so the concurrency group keeps only
the latest run for the issue; earlier runs show as cancelled and the final run
reconciles. Run the workflow manually for one issue with:

```bash
gh workflow run work-tracking.yml -f issue_number=<number>
```

## Workflow: heavy-tests (separate file)

Implemented at `.github/workflows/heavy-tests.yml`. This workflow is the only
LocalNet lane **outside** the PR graph: it never runs on `pull_request` or
`push`, is not part of the `Gate`, and cannot block a merge. It runs the
cap-scale suites (`test/99-*`). It runs:

- on a daily `schedule` (04:00 UTC = 05:00 CET, 06:00 CEST in summer), from the default branch; the
  schedule runs both cap outcomes;
- on `workflow_dispatch`, with an optional `ref` input (branch, tag, or SHA) and
  a `suite` choice (`all`, `failed`, `claimed`; default `all`).

The `failed` and `claimed` jobs run in **parallel** on separate runners, each
with its own LocalNet:

- `failed` - `npm run test:cap:failed`: fills a 524,287-position tree, then
  exercises the worst-case refund, the post-delete vault refunds, and the
  residual sweep;
- `claimed` - `npm run test:cap:claimed`: fills the same tree, then claims and
  deletes.

Each job builds the contracts, starts LocalNet through `setup-algokit`, and
stops the indexer pipeline (`indexer`, `conduit`, `postgres`) before the run:
the suites read algod only,
and the indexer's database would otherwise consume the runner disk over the
multi-hour run. The measured pledge path is about 35 positions/s, so each job
needs roughly 5 hours; the timeout is the 360-minute GitHub-hosted maximum. The
suites stream an initial line, a heartbeat with the pledge rate and ETA every
5,000 positions (~2.5 minutes at the measured rate), and phase lines for the
deadline, refunds, delete, and claim/finalize. A job that cannot finish
inside the limit fails without affecting the other outcome. The SDK LocalNet
suite runs in the PR graph and the SDK release; the CLI LocalNet lane runs in the
PR graph.

The `05`-`07` scale, boundary, and randomized-sequence suites are **not** in this
workflow: they run in the `integration-test-contracts` job in the PR `build-and-test`
workflow, together with the `00`-`04` contract files.

## Workflow: codeql (separate file)

Implemented at `.github/workflows/codeql.yml` with the query and path config in
`.github/codeql/codeql-config.yml`. It uses advanced setup because the repository
needs path filters for generated and build output; default setup and advanced
setup cannot run CodeQL on the same repository at once, so default setup stays
disabled.

The workflow analyzes `javascript-typescript`, `actions`, and `python` in
parallel with `build-mode: none`, so it needs no project build or dependency
install. It uses the `security-and-quality` query suite, which adds
maintainability queries to the security set, and ignores
`projects/constants/dist`, `projects/contracts/smart_contracts/artifacts`,
`projects/sdk/src/generated`, `**/dist`, `**/coverage`, and `**/node_modules`.

It runs:

- on `pull_request` to `main` and `push` to `main`;
- weekly on Monday at 04:17 UTC;
- on `workflow_dispatch`.

Each language uploads SARIF under `/language:<language>`. Results appear under
**Security → Code scanning** and as pull-request annotations; they do not block
a merge until a ruleset requires code-scanning results. Triage new alerts: fix
real findings, dismiss false positives with a reason, and record follow-up
issues for accepted risk. Alerts notify watchers with security notifications
enabled, not every contributor.

The three-language matrix typically completes in 5–10 minutes; the job timeout
is 30 minutes.

All four release workflows share the same shape: every `prep` job is gated on
`refs/heads/main`, `assert-unpublished.ts` stops on anything other than an npm
`E404`, and the tarball packed in prep is the artifact the smoke and publish
jobs install and `npm publish --tarball ... --ignore-scripts` ships. A failed
smoke, publish, or version check therefore cannot burn a GitHub tag.

## Workflow: release-contracts (separate file)

Implemented at `.github/workflows/release-contracts.yml`. Manual
(`workflow_dispatch`) release of the **contract artifacts**: it builds the
contracts from the dispatched commit, runs the offline contract tests and the
package check, attaches the compiled per-app artifacts to a GitHub Release
tagged `contracts-v<version>` as one tarball per artifact kind -
`arc56.tar.gz` (ARC-56 specs), `arc32.tar.gz` (ARC-32 specs), `teal.tar.gz`
(approval/clear TEAL), and `puya.tar.gz` (`*.puya.map` source maps) - each
keeping the per-app directories, and publishes the matching
`@kasakame/contracts` npm package from the same build. Generated clients are
never attached or published. Its own file because it is a release, not a CI
gate: it runs manually (contracts rarely change) and needs `contents: write`
to create the release. The version is a dispatch input and must match
`projects/contracts/package.json`; bump that version in the release commit.
`prerelease` defaults on while the interface can still break on TestNet; GitHub
pre-release status only affects the "Latest" label, not downloads by tag.

The npm tarball is the tested artifact passed from the prep job to the smoke and
publish jobs, so `npm publish` publishes exactly the checked bytes. The smoke
job installs the tarball in a clean consumer and reads an ARC-56 spec. The
publish job uses npm OIDC trusted publishing with `--provenance`. The GitHub
release and `contracts-v<version>` tag are created in a final job after prep,
smoke, and publish succeed; prep runs with `contents: read`, so a failed check
or publish cannot consume the tag. Every release prep runs only on
`refs/heads/main`. `dry_run` defaults to true and skips both the GitHub release
and the npm publish.

The SDK installs `@kasakame/contracts` at the version in
`projects/contracts/package.json` and regenerates its clients from
`dist/arc56` with its own pinned generator; `SDK_SPECS=local` uses the
contracts project's artifacts for contracts, `utils_core`, or `constants` changes
and local contract work. Nothing generated is committed. The other tarballs
serve deployers and verifiers: the ARC-32 specs for legacy tooling, and the
TEAL plus source maps for independent recompile-and-verify audits.

Configure the trusted publisher for `@kasakame/contracts` on npmjs.com
(package Settings → Trusted Publisher) with GitHub owner `kasakame`, repository
`kasakame`, workflow `release-contracts.yml`, and no environment. Enable
**Allow npm publish**. Configure the trusted publisher before the next
contracts release; that OIDC release validates it, and an unused configuration
expires after 2 days.

## Workflow: release-constants (separate file)

Implemented at `.github/workflows/release-constants.yml`. Manual
(`workflow_dispatch`) release of `@kasakame/constants`; no reviewer gate (single
developer). The version is `projects/constants/package.json`; bump it in the
release commit. The dispatch inputs mirror the SDK release:

- `version`: required, without the `v` prefix; must match the package version.
- `dry_run`: defaults to `true`; runs the gate, smoke test, package inspection,
  and the prep publish dry-run, but skips the real publish and registry check.

Prerelease versions publish under the `next` dist-tag, finals under `latest`.

- `prep` installs the package, validates the input version against
  `package.json` and that it is unpublished, builds `dist`, verifies the
  committed `dist` is unchanged, formats, lints, type-checks, packs and
  verifies the npm tarball, dry-runs the publish from that tarball, and installs
  it in a clean consumer to import the compiled values. It uploads the tested
  tarball.
- `publish` downloads the tested tarball, verifies the version, and, when
  `dry_run=false`, publishes it with `--tarball ... --ignore-scripts` using the
  `next`/`latest` dist-tag through npm OIDC trusted publishing
  (`id-token: write`) with `--provenance`, then polls the registry for the
  version for up to 10 minutes.

Configure the trusted publisher for `@kasakame/constants` on npmjs.com
(package Settings → Trusted Publisher) with GitHub owner `kasakame`, repository
`kasakame`, workflow `release-constants.yml`, no environment, and **Allow npm
publish** enabled. Release it before the SDK and CLI: both declare it as a peer
dependency, and their smoke tests install it from the registry. Configure the
trusted publisher before the next constants release; an unused configuration
expires after 2 days.

## Workflow: release-sdk (separate file)

Implemented at `.github/workflows/release-sdk.yml`. Manual (`workflow_dispatch`)
release of `@kasakame/sdk`; no reviewer gate (single developer). The version is
`projects/sdk/package.json`; bump it in the release commit. The dispatch inputs
are:

- `version`: required, without the `v` prefix; must match the package version.
- `dry_run`: defaults to `true`; runs the gate, integration suite, smoke test,
  package inspection, and the prep publish dry-run, but skips the real publish
  and registry check.

Prerelease versions publish under the `next` dist-tag, finals under `latest`.

- `prep` is Node/npm only and never builds the contracts: it validates the
  input version against `package.json` and that it is unpublished, installs the
  released `@kasakame/contracts` at the version in
  `projects/contracts/package.json`, regenerates clients, compiles TypeScript,
  lints, format-checks, type-checks, runs coverage, packs and verifies the npm
  tarball, and dry-runs the publish from that tarball. Each command is its own
  step. It uploads the tested tarball and the generated clients.
- `integration` starts LocalNet, downloads the prep-generated clients and the
  tested `dist/`, checks the dist imports, and runs `npm run test:integration`.
  It gates the publish.
- `smoke` runs `projects/utils/release/smoke/sdk.ts`: it installs the prep
  tarball into a clean consumer (npm pulls the
  `@kasakame/constants` and `@algorandfoundation/algokit-utils` peer
  dependencies from the registry), checks the version and
  `LICENSE`, imports the public API, verifies `SPECS_VERSION` against the
  contracts package version, and checks that every `dist/*.js.map` embeds its
  TypeScript source with no `.d.ts.map` published. It gates the publish.
- `publish` downloads the tested tarball, verifies the version, and, when
  `dry_run=false`, publishes it with `--tarball ... --ignore-scripts` using the
  `next`/`latest` dist-tag through npm OIDC trusted publishing
  (`id-token: write`) with `--provenance`. It then polls the registry for the
  version, allowing 10 minutes: npm stages a new package and the first publish
  took about 2.5 minutes to become visible. A dry run stops before the publish
  and registry check.

Configure the trusted publisher for `@kasakame/sdk` on npmjs.com (package
Settings → Trusted Publisher) with GitHub owner `kasakame`, repository
`kasakame`, workflow `release-sdk.yml`, and no environment. Enable **Allow npm
publish**; leave **Allow npm dist-tag** off, because the workflow only passes
`--tag` to `npm publish` and never runs `npm dist-tag`. `npm stage publish` is
always allowed and needs no opt-in. The `npm trust github` CLI is the
equivalent (`--allow-publish`).

A new trusted publisher must complete its first publish within 2 days or it
expires and must be recreated. OIDC publishes do not prompt for 2FA: the job
exchanges the GitHub identity for a short-lived token. 2FA still gates
interactive actions (npmjs.com login, `npm trust`, and `npm stage approve`).
The package's Publishing access is set to "Require two-factor authentication
and disallow tokens" so only the trusted publisher can publish.

The frontend is built and deployed outside this repository's workflows against
the published SDK; it has no release workflow of its own.

Then dispatch the workflow from `main` with `dry_run=false`.

## Workflow: release-cli (separate file)

Implemented at `.github/workflows/release-cli.yml`. Manual (`workflow_dispatch`)
release of `@kasakame/cli`; no reviewer gate (single developer). The version is
`projects/cli/package.json`; bump it in the release commit. The dispatch inputs
mirror the SDK release:

- `version`: required, without the `v` prefix; must match the package version.
- `dry_run`: defaults to `true`; runs the gate, smoke test, package inspection,
  and the prep publish dry-run, but skips the real publish and registry check.

Prerelease versions publish under the `next` dist-tag, finals under `latest`.

- `prep` is Node/npm only and installs the **published** SDK with `npm ci` -
  never the `file:../sdk` copy, because a released CLI must ship against a
  released SDK. It validates the input version against `package.json` and that
  it is unpublished, lints, formats, type-checks, runs coverage, builds, packs
  and verifies the npm tarball, and dry-runs the publish from that tarball.
  Each command is its own step. It uploads the tested tarball.
- `smoke` runs `projects/utils/release/smoke/cli.ts`: it installs the prep
  tarball into a clean consumer (npm pulls the `@kasakame/constants` peer
  dependency from the registry), checks the version and `LICENSE`, and runs
  `kasakame --help`. It gates the publish.
- `publish` downloads the tested tarball, verifies the version, and, when
  `dry_run=false`, publishes it with `--tarball ... --ignore-scripts` using the
  `next`/`latest` dist-tag through npm OIDC trusted publishing
  (`id-token: write`) with `--provenance`. It then polls the registry for the
  version for up to 10 minutes, like the SDK release. A dry run stops before the
  publish and registry check.

Configure the trusted publisher for `@kasakame/cli` on npmjs.com (package
Settings → Trusted Publisher) with GitHub owner `kasakame`, repository
`kasakame`, workflow `release-cli.yml`, no environment, and **Allow npm
publish** enabled. The first-publish window and 2FA enforcement described for
the SDK apply here too. Release the SDK first: the CLI depends on the published
`@kasakame/sdk`. The package, its signers, and its commands are documented in
[`cli.md`](cli.md).

## Release and distribution

These decisions cover how the protocol and its clients ship; the implementation
order is in the [v0.2.0 release](https://github.com/kasakame/kasakame/issues/83) and the
[CLI commands epic](https://github.com/kasakame/kasakame/issues/54).

| Artifact | Canonical channel | Version | Notes |
| --- | --- | --- | --- |
| ARC-56/ARC-32 specs, TEAL, source maps | GitHub Release and npm | `contracts-vX.Y.Z` | GitHub holds the audit tarballs; `@kasakame/contracts` is the npm package. |
| `@kasakame/contracts` | npm | `X.Y.Z` | Same build as the GitHub release; the SDK reads its ARC-56 specs. |
| `@kasakame/sdk` | npm | `X.Y.Z` (independent) | The only contract consumer; records the contracts version it was built against. |
| `@kasakame/constants` | npm | `X.Y.Z` (independent) | Protocol, fee, and AVM values; the SDK and CLI declare it as a peer dependency. |
| `@kasakame/cli` | npm | `X.Y.Z` | Depends on the SDK; public indexer only, no backend. |
| Frontend | static host | deploy | Built against a published SDK for frontend-only changes. |
| Backend | deploy | - | Optional service; not an npm package. |

- **The npm package is the install channel; the GitHub release is the audit
  bundle.** `@kasakame/contracts` ships the same ARC-56, ARC-32, TEAL, and source
  maps from the same commit, with no source or generated clients. The GitHub
  release stays canonical for independent verification.
- **Generated artifacts are never committed.** The contracts deployer and the
  SDK are the only client generators; the frontend and CLI consume the SDK.
  Everything is regenerated from the contracts package with the pinned
  generator.

### Shared release scripts

`projects/utils/release/` holds the release mechanics used by all four
workflows, in three folders:

- `packaging/` - `packages.ts` (expected files, forbidden paths, smoke entry,
  and SDK contracts version), `check-tarball.ts` (pack once and run both
  checks), `verify-tarball.ts` (contents, metadata, and entry points), and
  `pack-smoke.ts` (clean-consumer install and smoke).
- `publish/` - `validate-version.ts`, `assert-unpublished.ts`, `publish.ts`, and
  `verify-published.ts`.
- `smoke/` - the per-package smoke entries: `constants.ts`, `sdk.ts`, `cli.ts`,
  and `contracts.ts`.

PR lanes pack and verify all four published packages. `check-constants`,
`compile-contracts`, `build-sdk`, and `check-cli` run the package's `test:pack`
after the build. That script packs the tarball once, runs `verify-tarball.ts`,
and installs it in a clean consumer with `pack-smoke.ts`; the package scripts
pass only the current directory, and `packages.ts` supplies the rest. The checks
fail on a missing README, LICENSE, entry point, expected artifact folder,
forbidden source path, or a broken install, export, bin, or peer.

The release workflows use the same package config through
`verify-tarball <package> <tarball>` and `pack-smoke <package> <tarball>`, so PR
and release checks cannot drift.

`release/smoke/constants.ts` imports the runtime values and the `/source` entry,
`sdk.ts` imports the public API and checks `SPECS_VERSION`, `cli.ts` runs
`kasakame --help`, and `contracts.ts` reads the four artifact folders.
Package-specific packaging stays in the package:
`projects/contracts/scripts/packaging/stage-package.ts` and
`projects/sdk/scripts/codegen.ts`.

### Versions and release order

- `contracts-vX.Y.Z` and `@kasakame/contracts@X.Y.Z` are the
  `projects/contracts/package.json` version. The SDK installs that package
  version and exports its version as `SPECS_VERSION`.
- All four release workflows validate the dispatch version against their
  project `package.json` with
  `projects/utils/release/publish/validate-version.ts`; it also chooses the
  `next`/`latest` dist-tag.
- Publishing goes through `projects/utils/release/publish/publish.ts`
  (provenance, public access, dist-tag, optional tarball) and
  `projects/utils/release/publish/verify-published.ts` (40 attempts, 15 seconds
  apart).
- The SDK and CLI `0.1.0` publishes are done. Configure each package's trusted
  publisher before its next release; no temporary `NPM_TOKEN` is needed, and an
  unused trusted-publisher configuration expires after 2 days.
- Release in order: contracts (GitHub release and npm package) → constants →
  SDK → frontend/CLI. A frontend-only change tests and deploys against the
  published SDK.
- Publish `0.1.0-rc.N` before `0.1.0`. The workflow maps prerelease versions to
  the `next` dist-tag and finals to `latest`; npm versions and `contracts-v*`
  tags are never reused.

### npm publishing

- Publish `@kasakame/constants` first, then `@kasakame/sdk`, then
  `@kasakame/cli`. All three are public packages with a `files` whitelist.
- The SDK publishes only `dist/` plus the package metadata, README, and
  `LICENSE`; `publishConfig.access: "public"` makes the scoped package public.
- Published packages carry the root MIT `LICENSE` (copy it into each package
  directory) and declare `"license": "MIT"` in `package.json`.
- `release-contracts`, `release-constants`, `release-sdk`, and `release-cli` use
  npm OIDC trusted publishing; every publish passes `--provenance`. Set each
  package's publishing access to "Require two-factor authentication and disallow
  tokens" so only the trusted publisher can publish.
- **Planned hardening:** enable GitHub immutable releases for `contracts-v*`,
  attach a `SHA256SUMS` asset, and verify it in the SDK codegen. Until then, the
  tag is the pin.
- The SDK must build without the contracts checkout: codegen reads the installed
  `@kasakame/contracts` package by default. `SDK_SPECS=local` is the explicit
  override for contracts, `utils_core`, or `constants` changes and local contract work.

### Repository shape

- Stay a monorepo for now; deployment layout is independent of repository
  layout. The SDK's spec-only build is what makes a split possible.
- Split only on a trigger: separate access/audit boundaries, divergent release
  cadence, CI cost, external teams, or conflicting deploy pipelines. A split
  moves contracts to its own repo, releases the contracts package and audit
  bundle from there, and adds a separate SDK repo that pins those releases; the
  frontend then pins published SDK versions.

## Testing taxonomy

Contracts, frontend, and CLI test differently. Contract suites are offline AVM
tests with a 100% lines/branches/functions gate; frontend suites are Vitest
unit + component tests with a 100% gate on components and utils. The CLI's suite
is Vitest over the command layer with a mocked SDK and WalletConnect transport,
also gated at 100% on `src`, and its lane builds the package too. The SDK's
suite is pure Vitest over the chain layer (claim-tree math, replay, campaign
reads, and writes) with a 100% gate on `src`; `build-sdk` runs codegen first
(from the same-run artifacts with `SDK_SPECS=local`, or the pinned release) and
SDK verification consumes the generated clients so they resolve at import time.
SDK verification also regenerates the committed claim-tree vectors from the
Python oracle and fails if they drifted. Test layers are described in [`testing.md`](testing.md) (contracts and
[CLI](testing.md#cli-tests)) and [`frontend.md`](frontend.md) (frontend).

The offline contract tests don't need the AlgoKit CLI or Docker because the
`algorand-typescript-testing` transformer runs the contract source directly
under Node - the contracts verification job is pure Node and consumes nothing
from `compile-contracts`, never the compiled TEAL. `build-sdk` downloads
`contracts-artifacts` when `compile-contracts` ran (see above for why); SDK
verification consumes `sdk-generated`, and the frontend, CLI, and CLI LocalNet
lanes install the published SDK or the packed `sdk-dist` copy.

## Caching

No custom Docker image is built for any job. Tooling installs on the runner
and caches:

- **Node** - `.github/actions/setup-node-project` wraps `actions/setup-node@v7`
  with Node 24 and `cache: npm`, keyed on the project's `package-lock.json`.
  This caches the npm cache, so `npm ci` installs from it and is usually
  seconds on cache hits.
- **AlgoKit (Python)** - `.github/actions/setup-algokit` installs the pinned
  AlgoKit CLI via `pipx`, caches `~/.local` by AlgoKit version, Python version,
  and runner OS, and optionally starts LocalNet. It is used by the contract and
  integration jobs, the release workflows, and `heavy-tests`. The install is
  fast relative to the Docker container startup that dominates the integration
  jobs.

The Docker images in CI are **prebuilt**: `rhysd/actionlint:1.7.12` for
`repo-lint`, the Postgres service (backend job), and the algod/indexer
sandbox (integration job). `comment-lint` needs only Node's TypeScript
stripping and no image or install. If runner install time ever justifies a custom CI
image, publish it once to GHCR and rebuild only when its `Dockerfile` changes.

## Dependency updates

[`.github/dependabot.yml`](../.github/dependabot.yml) checks GitHub Actions and
the seven npm projects weekly. One npm entry covers every project, so the
shared toolchain (lint, format, test, and codegen) updates through
cross-directory groups: each shared dependency gets one pull request that
updates every project using it. Project-specific minor and patch updates stay
grouped per project. Major updates of shared tooling get one pull request per
dependency across projects; project-specific majors stay individual. A
seven-day cooldown applies to version updates.

Security updates stay ungrouped, so Dependabot can deduplicate each one
against open version pull requests; major security fixes and the major-version
ignores still apply. The frontend pins `ws` and `bn.js` through `overrides` to
the patched 7.5.x and 4.12.x releases.

A few advisories stay open because the fix needs a parent major that is not
available yet:

- `decode-uri-component` (frontend runtime): WalletConnect v1's
  `query-string@6` requires the CommonJS 0.2 API. The patched 0.5.1 is
  ESM-only, so an override breaks `require`, and Defly still ships
  WalletConnect v1 through `@txnlab/use-wallet-defly`. Accepted: the exposure
  is parsing a wallet URI in the browser (a client-side denial of service), and
  the fix waits for a Defly SDK that no longer ships WalletConnect v1.
- `glob` (backend runtime): `node-pg-migrate@9` pins `glob@~13`; the patched
  release is glob 14. Accepted until `node-pg-migrate` allows the major;
  migrations scan trusted local files.
- `minimatch` (backend runtime, contracts development): the parents pin `^10`;
  the patched release is 11. Accepted with `glob`, and in contracts until
  `puya-ts` moves.
- `elliptic` (frontend and contracts development): no patched version exists.
  Low severity in build and test tooling only.

Revisit these when the parents allow the fixed majors; do not force major
overrides. They stay tracked under #65.

Dependabot PRs run the normal change-filtered lanes, so a dependency update
gets the same checks as any other change. A manifest or lockfile change also
runs `dependency-review`. A shared update touches several projects, so their
lanes run together in one pull request.

## Artifacts - sharing build output between jobs

`compile-contracts` and `build-sdk` upload the build outputs the other jobs
download, so nothing is compiled or built twice:

- **`contracts-artifacts`** - `projects/contracts/smart_contracts/artifacts`
  (TEAL, ARC-32/56 specs). Consumed by `build-sdk` (codegen input),
  `integration-test-contracts`, and `integration-test-cli`. The separate
  `heavy-tests` workflow builds its own artifacts.
- **`sdk-generated`** - `projects/sdk/src/generated` (generated clients).
  Consumed by SDK verification and the SDK LocalNet integration job;
  verification regenerates them when `build-sdk` was skipped.
- **`sdk-dist`** - `projects/sdk/dist` (compiled package). Consumed by
  `check-frontend`, `check-cli`, and `integration-test-cli`, which install it as
  `file:../sdk`.

Producer uploads use `overwrite: true`, so re-running a failed job does not
collide with the previous attempt's artifact. The artifacts and `release-sdk`'s
`sdk-dist` are kept for 7 days - long enough to debug a failed run, short
enough not to hoard storage.

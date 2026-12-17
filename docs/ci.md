# CI

GitHub Actions setup across [`build-and-test`](../.github/workflows/build-and-test.yml), [`work-tracking`](../.github/workflows/work-tracking.yml), [`heavy-tests`](../.github/workflows/heavy-tests.yml), [`codeql`](../.github/workflows/codeql.yml), and the four manual release workflows (`release-{contracts,constants,sdk,cli}.yml`). Test suite details live in [`testing.md`](testing.md).

## Design principles

- **Build once, share artifacts:** `compile-contracts` uploads `contracts-artifacts` and `build-sdk` uploads `sdk-generated` and `sdk-dist` (7-day retention, `overwrite: true`) so downstream verification and LocalNet jobs never recompile.
- **Composite setup actions:** `.github/actions/setup-node-project` (Node 24 + per-project npm cache) and `.github/actions/setup-algokit` (pinned AlgoKit CLI via `pipx` + `~/.local` cache + optional LocalNet) keep tool upgrades in one place.
- **Centralized path filtering:** one `changes` job (`dorny/paths-filter@v4.0.3`) publishes `run_*` booleans so every job reads a single condition and keeps a stable status-check name. Manual `workflow_dispatch` forces the full graph.
- **Report all failures in one pass:** verification jobs run `format` (`prettier --check`) → `lint` → `check-types` → `test:coverage` → `build` / `test:pack` using `!cancelled()` so one failure never hides later checks. Producer jobs (`compile-contracts`, `build-sdk`) fail fast.
- **Run once per change, least privilege:** `build-and-test` runs on `pull_request` and `push` to `main` (cancelling superseded PR runs), defaults to `contents: read`, sets `persist-credentials: false` on every checkout, and bounds every job with `timeout-minutes`.

## Job graph

```mermaid
flowchart TD
    changes["Detect changes<br/>(changed paths)"]
    comments["Lint comments<br/>(one-line prose rule)"]
    repo["Lint repo<br/>(workflows / shell / markdown / security)"]
    deps["Review dependencies<br/>(manifest or lockfile)"]
    buildc["Compile contracts<br/>(TEAL + specs + size + pack)"]
    contracts["Check contracts<br/>(format/lint/types/coverage)"]
    buildsdk["Build SDK package<br/>(codegen + tsc + pack)"]
    sdk["Check SDK<br/>(format/lint/types/coverage/spec/vectors)"]
    frontend["Check frontend<br/>(checks + bundle)"]
    cli["Check CLI<br/>(checks + build + pack)"]
    backend["Check backend<br/>(checks + Postgres + build)"]
    utils["Check utils<br/>(format/lint/types/coverage)"]
    constants["Check constants<br/>(build/format/lint/types/coverage/pack)"]
    integrationcontracts["Contracts LocalNet integration"]
    integrationsdk["SDK LocalNet integration"]
    integrationcli["CLI LocalNet integration"]
    gate["Gate<br/>(single required check)"]

    changes --> repo & deps & buildc & contracts & buildsdk & sdk & frontend & cli & backend & utils & constants & integrationcontracts & integrationsdk & integrationcli & gate
    comments --> gate
    buildc -->|"contracts-artifacts"| buildsdk & integrationcontracts & integrationcli
    contracts -->|"verification finished"| integrationcontracts
    buildsdk -->|"sdk-generated"| sdk & integrationsdk
    buildsdk -->|"sdk-dist"| frontend & cli & integrationcli
    repo & deps & buildc & contracts & buildsdk & sdk & frontend & cli & backend & utils & constants & integrationcontracts & integrationsdk & integrationcli --> gate
```

## Workflow: build-and-test

Implemented at [`.github/workflows/build-and-test.yml`](../.github/workflows/build-and-test.yml) (17 jobs; `Gate` is the single required branch-protection check). Filter definitions (`contracts`, `contracts_chain`, `contracts_deploy`, `sdk`, `sdk_chain`, `cli`, `cli_chain`, `packaging`, `frontend`, `backend`, `utils`, `utils_core`, `constants`, `dependencies`, `ci`, `ci_support`, `markdown`, `shell`, `workspace`) live in the `changes` job:

- `utils_core` covers `projects/utils/{package.json,package-lock.json,program-hash.ts,testing/**,scripts/localnet/network.ts}` (including the shared claim-tree reference and the deploy network check), triggering contract and SDK lanes; `release/`, `work-tracking/`, and the other demo/localnet scripts run only `check-utils` outside the `packaging` lane.
- `packaging` covers `projects/utils/release/**` and `projects/contracts/scripts/packaging/**`, triggering the four `npm run test:pack` smokes without the LocalNet lanes.
- `workspace` (unmatched root config such as `.prettierrc.json`) fails open to verification jobs without compiling contracts or running LocalNet; `ci_support` (`.github/{actions,scripts}`) also triggers `compile-contracts` and `build-sdk` so verification lanes exercise both setup actions and `install-local-sdk.sh` without running LocalNet. Docs images, licenses, and inert root files run no project lane.

| Job | Trigger (`run_*`) | Tooling | Artifacts / key checks |
| --- | --- | --- | --- |
| `changes` | Always | — | Runs `dorny/paths-filter`; needs `pull-requests: read` |
| `comment-lint` | Always | Node 24 | `check-comments.ts --self-test` + full repo scan (no install) |
| `repo-lint` | `ci \|\| shell \|\| markdown` | Node, Docker (`actionlint`), `pipx` (`zizmor`), `shellcheck` | `actionlint`, `zizmor` ([`zizmor.yml`](../zizmor.yml); step-scoped `# zizmor: ignore` comments for the released-package installs), `shellcheck -x`, `markdownlint-cli2`, `lint:docs` |
| `dependency-review` | PR + `dependencies` | — | Fails on high-severity runtime vulnerabilities |
| `compile-contracts` | `contracts_chain \|\| contracts_deploy \|\| cli_chain \|\| sdk_chain \|\| utils_core \|\| constants \|\| packaging \|\| ci_support` | Node, AlgoKit | `npm run build`, `test:size`, `test:pack`; uploads `contracts-artifacts` |
| `check-contracts` | `contracts \|\| utils_core \|\| constants \|\| workspace \|\| ci_support` | Node | Pure Node (no build): format, lint, types, offline `test:coverage` |
| `build-sdk` | `sdk_chain \|\| contracts_chain \|\| contracts_deploy \|\| cli_chain \|\| utils_core \|\| constants \|\| packaging \|\| ci_support` | Node | Downloads `contracts-artifacts` if built (`SDK_SPECS=local`), runs `build` + `test:pack`; uploads `sdk-generated` + `sdk-dist` |
| `check-sdk` | `contracts \|\| sdk \|\| utils_core \|\| constants \|\| workspace \|\| ci_support` | Node | Consumes `sdk-generated` (or runs codegen); format, lint, types, `spec:check`, `test:coverage`, and vector drift check |
| `check-frontend` | `contracts \|\| sdk \|\| constants \|\| frontend \|\| workspace \|\| ci_support` | Node | Installs published SDK or packed `sdk-dist`; checks, coverage, `vite build` |
| `check-cli` | `contracts \|\| sdk \|\| constants \|\| cli \|\| workspace \|\| packaging \|\| ci_support` | Node | Installs published SDK or packed `sdk-dist`; checks, coverage, `build`, `test:pack` |
| `check-backend` | `backend \|\| workspace \|\| ci_support` | Node, Postgres | Format, lint, types, `db:migrate`, `test:coverage`, `build` |
| `check-utils` | `utils \|\| constants \|\| workspace \|\| ci_support` | Node | Format, lint, types, `test:coverage`, work-tracking `--help` smoke |
| `check-constants` | `constants \|\| workspace \|\| packaging \|\| ci_support` | Node | `build` + `git status --porcelain -- projects/constants/dist`, checks, `test:coverage`, `test:pack` |
| `integration-test-contracts` | `contracts_chain \|\| contracts_deploy \|\| utils_core \|\| constants` | Node, AlgoKit, Docker | Consumes `contracts-artifacts`; runs `00`–`08` (or `01` alone on deploy-only changes) even if `check-contracts` failed |
| `integration-test-sdk` | `sdk_chain \|\| contracts_chain \|\| utils_core \|\| constants` | Node, AlgoKit, Docker | Consumes `sdk-generated`; runs SDK LocalNet `00`–`11` |
| `integration-test-cli` | `cli_chain \|\| sdk_chain \|\| contracts_chain \|\| utils_core \|\| constants` | Node, AlgoKit, Docker | Consumes `sdk-dist` + `contracts-artifacts` (`CLI_SPECS=local` when contracts changed); runs CLI LocalNet `00`–`04` |
| `gate` | Always | Runner | Passes when every job is `success` or `skipped` |

### SDK and contract resolution in CI

- **Contracts → SDK:** `scripts/codegen.ts` reads installed `@kasakame/contracts/dist/arc56` by default, or `projects/contracts/smart_contracts/artifacts` when `SDK_SPECS=local` (used whenever `compile-contracts` ran in the same workflow).
- **Constants & SDK → Consumers:** `build-and-test` lanes always pass `LOCAL_CONSTANTS: 'true'` so `.github/scripts/install-local-sdk.sh` (and `pack-smoke.ts`) overlays the committed workspace `file:../constants` and removes any semver-mismatched nested copy under `node_modules/@kasakame/sdk/node_modules/@kasakame/constants`. When `run_build_sdk` is true, downstream lanes also pass `LOCAL_SDK: 'true'` to overlay `file:../sdk` via `npm install --no-save --install-links` without mutating lockfiles; `npm ci` restores published deps locally.

## Other workflows

- **`work-tracking`** ([`.github/workflows/work-tracking.yml`](../.github/workflows/work-tracking.yml)) — runs `check-issue` and `epic-automation` on issue/field events; full setup and `PROJECT_TOKEN` details live in [`work-tracking.md`](work-tracking.md).
- **`heavy-tests`** ([`.github/workflows/heavy-tests.yml`](../.github/workflows/heavy-tests.yml)) — daily at 04:00 UTC + manual (`ref`, `suite: all|failed|claimed`), outside the PR gate. Runs `99-cap-failed` and `99-cap-claimed` (~5 h each, 360 min timeout, ~35 pledges/s) in parallel on separate runners with LocalNet's indexer/conduit/postgres stopped to protect runner disk. Files `00`–`08` (including `06`–`08` scale/boundary/sequence suites) run in `build-and-test`, not here.
- **`codeql`** ([`.github/workflows/codeql.yml`](../.github/workflows/codeql.yml), config in [`.github/codeql/codeql-config.yml`](../.github/codeql/codeql-config.yml)) — advanced setup (`security-and-quality`, `build-mode: none`) analyzing `javascript-typescript` and `actions` on PR/push to `main`, Monday 04:17 UTC, and manual dispatch, ignoring generated and build output. Uploads SARIF annotations under **Security → Code scanning** (non-blocking).

## Release workflows

All four manual (`workflow_dispatch`) workflows ship from `refs/heads/main` using shared scripts in `projects/utils/release/` (`packaging/`, `publish/`, `smoke/`). Full step-by-step release and TestNet deploy runbook lives in [`.agents/skills/kasakame-release/SKILL.md`](../.agents/skills/kasakame-release/SKILL.md).

**Shared contract across all four workflows:**

- **Inputs:** `version` (no `v` prefix; validated against `package.json` by `validate-version.ts` and verified unpublished via `assert-unpublished.ts`) and `dry_run` (defaults `true`, running prep/smoke without publishing or tagging). Prereleases publish to `next`; finals to `latest`.
- **Job bounds:** every `prep`, `smoke`, and `publish` job sets `timeout-minutes` (prep/smoke 15, publish 20), so a stuck install or registry poll cannot hang a release; SDK LocalNet `integration` keeps 45 and the contracts GitHub release 10.
- **Artifact integrity:** `prep` packs and verifies the tarball (`verify-tarball.ts` reads `package/package.json` from the packed artifact), uploads it, `smoke` installs that exact tarball in a clean consumer (`pack-smoke.ts`), and `publish` ships the same bytes via `publish.ts --tarball <path> --ignore-scripts` (which runs `npm publish <tarball> --provenance`) then polls npm for up to 10 minutes; `verify-published.ts` succeeds only when `npm view` prints the exact version, so an empty or mismatched result never confirms a publish.
- **OIDC trusted publishing:** configure each package on npmjs.com (**Settings → Trusted Publisher**: owner `kasakame`, repo `kasakame`, matching workflow file, no environment, **Allow npm publish** enabled; **Allow npm dist-tag** off; Publishing access set to require 2FA and disallow tokens). Unused trusted-publisher configs expire after 2 days.
- **Release order:** `@kasakame/contracts` → `@kasakame/constants` → `@kasakame/sdk` → consumer bump PR (`cli` + `frontend`) → `@kasakame/cli`. Frontend and backend deploy outside npm.

| Workflow | Package / outputs | Extra gates & notes |
| --- | --- | --- |
| `release-contracts.yml` | `@kasakame/contracts` + GitHub Release `contracts-v<version>` (`arc56`, `arc32`, `teal`, `puya` tarballs) | Builds contracts, runs offline tests + tarball smoke; creates GitHub tag/release only after npm publish succeeds (`prerelease` defaults `true`). Generated clients never published. |
| `release-constants.yml` | `@kasakame/constants` | Verifies committed `dist/` matches rebuild, runs offline `test:coverage`, and smoke tests both runtime and `/source` entries. Ship before SDK/CLI. |
| `release-sdk.yml` | `@kasakame/sdk` | Builds against installed `@kasakame/contracts` (never builds contracts); runs LocalNet `integration` + tarball `smoke` (`SPECS_VERSION` + embedded source maps, no `.d.ts.map`). |
| `release-cli.yml` | `@kasakame/cli` | Installs published `@kasakame/sdk` via `npm ci` (never `file:../sdk`); ships compiled JS only (no declarations or source maps) and smoke tests `kasakame --help`. |

PR lanes also run `npm run test:pack` in `check-constants`, `compile-contracts`, `build-sdk`, and `check-cli` using the same `projects/utils/release/packaging/` rules so PR and release packaging checks stay aligned. The `packaging` filter runs those four smokes when either packaging tree changes, without the LocalNet lanes.

## Caching and dependencies

- **Caching:** no custom Docker images. `setup-node-project` caches npm per `package-lock.json`; `setup-algokit` caches `~/.local` by AlgoKit/Python/OS; prebuilt images are digest-pinned `rhysd/actionlint:1.7.12` and Postgres 16 (bump the tag and digest together; Dependabot does not track workflow images), while LocalNet images come from AlgoKit.
- **Dependabot** ([`.github/dependabot.yml`](../.github/dependabot.yml)): checks Actions and all seven npm projects weekly with a 7-day cooldown, grouping shared toolchain updates across projects while keeping security updates ungrouped. Frontend overrides pin `ws` (7.5.x) and `bn.js` (4.12.x).
- **Accepted open advisories (tracked under #65, awaiting parent majors):**
  - `decode-uri-component` (frontend runtime): WalletConnect v1's `query-string@6` requires CommonJS 0.2 while patched 0.5.1 is ESM-only; waits for Defly to drop WalletConnect v1 (client-side URI parsing DoS).
  - `glob` (backend runtime): `node-pg-migrate@9` pins `glob@~13` (patched in 14); migrations scan trusted local files.
  - `minimatch` (backend runtime, contracts dev): parents pin `^10` (patched in 11); waits on `node-pg-migrate` and `puya-ts`.
  - `elliptic` (frontend/contracts dev): no upstream patch; low-severity dev/build tooling only.

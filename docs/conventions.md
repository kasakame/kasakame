# Conventions

Lint, format, TypeScript, layout, and packaging rules across the workspace. Shared lint configuration lives in [`eslint.config.base.mjs`](../eslint.config.base.mjs) and formatting in [`.prettierrc.json`](../.prettierrc.json); each project adds only its own globs, globals, ignores, and framework rules in `projects/*/eslint.config.mjs`.

## Code layout

One AlgoKit workspace, one package per concern, one public entry point per package. Structural move checklists live in [`.agents/skills/kasakame-structure/SKILL.md`](../.agents/skills/kasakame-structure/SKILL.md).

### Ownership

| Package / area | Owns | Public surface |
| --- | --- | --- |
| `contracts` | `Campaign`, `ClaimsVault`, and `Registry` programs; deploy and LocalNet suites | `smart_contracts/*/contract.algo.ts`; ARC-56 artifacts generated on build |
| `constants` | Protocol, fee, and AVM values (`src/index.ts`, single file of direct `export const`) | `@kasakame/constants` (`dist/`); `@kasakame/constants/source` for Puya |
| `sdk` | Claim-tree math, campaign reads, transaction assembly, vocabulary (`events.ts`, `codes.ts`, `operations.ts`) | `src/index.ts`; generated clients via `chain/clients.ts` (`spec/` unshipped) |
| `frontend` | React UI, wallet flow, and optional backend client | `src/Home.tsx`; feature barrels under `src/features/*/index.ts` |
| `cli` | Escape-hatch refund, withdraw, claim, abort, delete, and vault cleanup by app ID | `src/index.ts` |
| `backend` | Optional Fastify + Postgres auth, profiles, settings, IPFS uploads, campaign catalog, catalog moderation, and catalog chain watcher | `src/index.ts`; `app.ts` composes the service |
| `utils` | Private repo-local, release, work-tracking, test, and demo/LocalNet helpers (never published) | `.` (`program-hash.ts`), `./testing`, and `./localnet/network` |
| `docs` | Human-facing technical docs and this layout contract | Flat `docs/*.md` |
| `.agents/skills` | Repository skills for AI agents | `.agents/skills/<name>/SKILL.md` |

### Published packages vs private projects (`README.md` vs `docs/`)

- **Published npm packages (`contracts`, `constants`, `sdk`, `cli`):** each keeps a concise `projects/<pkg>/README.md` formatted for npmjs.com (title, one-line description, `## Install` with Node/peer requirements, usage, `## Documentation` links, and `## License` pointing to the package's copy of the root MIT `LICENSE`). READMEs omit Repository and Issues links; npmjs renders both from the `package.json` `repository` and `bugs` fields. Each `package.json` declares `author`, `description`, `keywords`, `license`, `repository.directory`, `homepage`, `bugs`, `engines`, `publishConfig.access: "public"`, and a `files` allowlist. Deep design and contributor reference live in `docs/`.
- **Private workspace projects (`frontend`, `backend`, `utils`):** documentation lives in `docs/` (`docs/frontend.md`, `docs/backend.md`, `docs/conventions.md`, `docs/testing.md`, `docs/work-tracking.md`), with no `projects/*/README.md`.
- **Workspace vs published package consumption:** private `@kasakame/utils` is installed via a `file:` dependency with `install-links = true` in `.npmrc` so npm packs it into `node_modules` and resolves its dependencies there; re-run `npm install` after edits (or `npm ci` for a clean copy). `@kasakame/constants` is consumed via `file:../constants` by private/compile-time packages (`contracts`, `frontend`, `backend`, `utils`) and from npm by published consumers (`sdk`, `cli`); `@kasakame/sdk` is consumed from npm by `cli` and the private deployable `frontend` and `backend` packages; see [`architecture.md#package-dependency-graph`](architecture.md#package-dependency-graph). Every project sets `engine-strict = true`, so an install fails on a Node version outside its `engines`.
- **Single-file constants:** `projects/constants/src/index.ts` uses direct `export const` declarations (no re-exports) because Puya requires inlineable source values; rebuild and commit `dist/` with every `src/` change.

### Folder maps

Colocated `*.spec.ts(x)` files are omitted for brevity.

#### Frontend

```text
projects/frontend/src/
├── App.tsx, Home.tsx, main.tsx, vite-env.d.ts
├── features/
│   ├── account/       AvatarPicker.tsx, Profile.tsx, Settings.tsx, useProfile.ts, useSettings.ts, index.ts
│   ├── layout/        Nav.tsx, Footer.tsx, index.ts
│   └── campaigns/
│       ├── index.ts
│       ├── browse/    BrowseReadNotices.tsx, CampaignList.tsx, CampaignListResults.tsx, CampaignListToolbar.tsx, browseFilters.ts, browsePage.ts, useCatalogPage.ts
│       ├── create/    CampaignDetailsFields.tsx, CampaignTermsFields.tsx, CreateCampaignForm.tsx, failure.ts,
│       │              formView.ts, pendingRegistration.ts, upload.ts, useCreateCampaign.ts, useCreateFields.ts, validation.ts
│       ├── detail/    CampaignDetail.tsx, CampaignActions.tsx, campaignFlags.ts, CampaignSummary.tsx,
│       │              ConfirmationLine.tsx, DeleteSection.tsx, DeletedCampaign.tsx, finalDayProtection.ts,
│       │              LeavesError.tsx, PledgeForm.tsx, PledgeSpendList.tsx, refundWindow.ts,
│       │              useCampaignDetail.ts, useCreatorDisplayName.ts, useRefundWindow.ts, WindowReadError.tsx
│       ├── pledges/   MyPledges.tsx
│       └── shared/    CampaignBadges.tsx, CampaignCard.tsx, CampaignImage.tsx, campaignState.ts, CreatorLink.tsx, messageTone.ts, metadata.ts, ProgressBar.tsx, statusBadge.ts, useCampaignMetadata.ts
├── lib/               backend/, algorand.ts, campaign.ts, documentTitle.ts, errors.ts,
│                      explorer.ts, format.ts, ipfs.ts, log.ts, session.ts, transaction.ts, wallets.ts
├── components/        AppLoading.tsx, ConnectWallet.tsx, Account.tsx, ErrorBoundary.tsx, ExternalLink.tsx
├── utils/             csp.ts, devLogClient.ts, devLogPlugin.ts, ellipseAddress.ts, env.ts, isRecord.ts, network/
├── interfaces/        network.ts
├── styles/            App.css
└── test/              campaign.ts, fetch.ts, required.ts, setup.ts, wallet.ts
```

#### Backend

```text
projects/backend/src/
├── app.ts             Fastify composer, DI, logging config, and route registration
├── index.ts           Process entry
├── campaign-id.ts     Canonical campaign app ID validation
├── cid.ts             CID guard and ipfs:// URI helpers
├── db.ts              Postgres pool, transaction helper, database URL, and migration runner config
├── env.ts             Required and integer environment validation
├── errors.ts          Typed error classes mapped by the global handler
├── http.ts            Shared HTTP helpers and typed Fastify app instance
├── log-redaction.ts   Pino logger setup and sensitive header/field redaction
├── startup.ts         Typed startup configuration parsing and validation
├── shutdown.ts        Bounded signal shutdown
├── rate-limit.ts      Request rate limiting and keying
├── record.ts          Shared record guard
├── schemas.ts         Shared TypeBox request/response schemas, Ajv formats, and metadata text validators
├── test-fixtures.ts   Shared test app, config, and pool fixtures
├── auth/              challenge.ts, ed25519.ts, guards.ts, routes.ts, session.ts, verify.ts
├── catalog/           routes.ts, schemas.ts, store.ts, sync.ts, watcher/ (campaign.ts, chain.ts, counts.ts, events.ts, loop.ts, metadata.ts, store.ts, sync.ts, transactions.ts, types.ts)
├── moderation/        routes.ts, store.ts
├── profiles/          contacts.ts, routes.ts, store.ts
└── uploads/           abuse.ts, cover.ts (all upload image presets), pinata.ts, quota.ts, routes.ts
```

`migrations/` sits at the package root with `.cjs` filenames (required by `node-pg-migrate`) and is ignored by ESLint. `openapi.yaml` is the committed OpenAPI document generated from the Fastify route schemas by `npm run spec:report` and verified by `npm run spec:check`. `scripts/` holds operator commands, the `db:check` migration round-trip verifier, and `spec.ts` (OpenAPI report/check). HTTP integration tests live in `test/` with helpers in `test/utils/`, configured by `vitest.integration.config.ts` to spawn the built `dist/index.js` against Postgres and a local fake Pinata server; LocalNet catalog-watcher tests use `*.localnet.test.ts` and `vitest.localnet.config.ts`.

#### SDK

```text
projects/sdk/
├── sdk-spec.yaml      Generated public spec (`npm run spec:report` / `spec:check`)
├── spec/              declarations.ts, public-api.ts, public-api.spec.ts, sdk-spec.spec.ts, consumer-literals.spec.ts, operation-contracts.spec.ts
├── scripts/           codegen.ts, spec.ts, generate-claimtree-vectors.ts
└── src/
    ├── index.ts
    ├── events.ts      Event catalog: EVENTS, SdkEventName, event types
    ├── codes.ts       Code maps, types, sorted lists, and contract-code adapters
    ├── operations.ts  Operation constants, OPERATIONS, operation types
    ├── errors.ts      SdkError, lookup table, matcher, classifier
    ├── campaigns/     decode.ts, view.ts, application.ts, header.ts, discovery.ts, read.ts, viewer.ts, cache.ts, index.ts
    ├── chain/         clients.ts, bytes.ts, concurrency.ts, selectors.ts, clock.ts, indexer.ts,
    │                  pages.ts, reads.ts, retry.ts, failure-log.ts, fees.ts, vault.ts, verify.ts
    ├── claim-tree/    tree.ts, proof.ts, fees.ts, claim-tree.vectors.ts, index.ts, indexer/
    ├── transactions/  submit.ts, create.ts, register.ts, pledge.ts, refund.ts, claim.ts, abort.ts,
    │                  delete.ts, cleanup.ts, confirmation.ts, write-log.ts, index.ts
    ├── runtime/       config.ts, log.ts, session-cache.ts, specs-version.ts
    └── generated/     Gitignored codegen output (imported via chain/clients.ts, codes.ts, errors.ts)
```

#### CLI, Contracts, Utils, Constants

```text
projects/cli/src/
├── index.ts           Process entry
├── options.ts         Shared CliOptions and command/network/signer types
├── log.ts             Shared CLI/SDK structured log writer and level filter
├── app/               run.ts, parse.ts, usage.ts, network.ts
├── commands/          one module per command, index.ts, test-fixtures.ts, shared/
└── auth/              open-session.ts, mnemonic/, wallet/

projects/contracts/
├── smart_contracts/   campaign/, claimsvault/, registry/ (contract.algo.ts + specs; artifacts/ gitignored)
├── deploy/            deployer.ts, registry.ts, claimsvault.ts, refund-window.ts, index.ts
├── scripts/           packaging/
└── test/              NN-*.test.ts, utils/, formulas.spec.ts, size-budget.spec.ts

projects/utils/
├── program-hash.ts    `.` entry
├── testing/           `./testing` entry (including claim-tree/ shared reference + property suite)
├── scripts/           check-comments.ts, demo/, localnet/, run-script.ts
├── release/           packaging/, publish/, smoke/
└── work-tracking/     config.json, config.ts, gh.ts, body-links.ts, component-tree.ts, inputs.ts, sub-issues.ts, CLI scripts

projects/constants/
├── src/index.ts       Single source file
└── dist/              Committed build output
```

### Import boundaries

Enforced by `import/no-restricted-paths` (TypeScript resolver):

- **Frontend:** `lib`, `components`, and `utils` never import `features`; cross-feature imports go through `features/<domain>/index.ts`.
- **SDK:** `src/generated/` enters only through `chain/clients.ts`, `src/codes.ts`, and `src/errors.ts`. Layering: `events` & `codes` → `operations` / `errors` → `runtime` → `chain` → `claim-tree` & `campaigns` → `transactions`. `src/` never imports `spec/`. The one inversion is the session-cache reset registry: feature caches register a reset with `runtime`, which never imports them.
- **CLI:** `app → commands → auth`, with `src/options.ts` below all three.
- **Backend:** `auth`, `catalog`, `moderation`, `profiles`, and `uploads` never import `app.ts`.
- **Contracts:** `smart_contracts/` never imports `deploy`, `scripts`, or `test`.
- **Cross-package:** import only package entry points or documented subpaths (`@kasakame/constants/source` in `.algo.ts` and release smoke; `@kasakame/utils/testing` in tests; `@kasakame/utils/localnet/network` in deploy and deploy tests); `@kasakame/*/src/*` and `@kasakame/*/dist/*` are blocked.

### Naming

| Item | Rule (enforced by `eslint-plugin-check-file`) |
| --- | --- |
| Frontend components | `PascalCase.tsx` (`main.tsx` entry) |
| Frontend modules / hooks | `camelCase.ts`; hooks start with `use` (documented convention) |
| Node package modules | `kebab-case.ts` (SDK, CLI, backend, contracts, utils); camelCase identifiers |
| Contract programs & specs | `contract.algo.ts` / `contract.algo.spec.ts` under snake_case `smart_contracts/<name>/` |
| Integration suites | `test/NN-*.test.ts` (sequential LocalNet and backend HTTP suites) and backend `test/NN-*.localnet.test.ts` (LocalNet suites) |
| Offline specs & fixtures | `*.spec.ts(x)` (unnumbered) and `test-fixtures.ts` |
| Folders / constants | `kebab-case` folders; `UPPER_SNAKE_CASE` protocol constants; `*.d.ts` exempt |

## TypeScript and scripts

Every `tsconfig.json` enables `strict`, `noUnusedLocals`, `noUnusedParameters`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `noImplicitReturns`, `forceConsistentCasingInFileNames`, and `skipLibCheck`.

- `contracts`, `constants`, and `utils` enable `verbatimModuleSyntax`; other packages enforce `@typescript-eslint/consistent-type-imports`. `utils` enables `allowImportingTsExtensions` for Node-run scripts.
- Executable `.ts` scripts run with Node 24 type stripping (`node scripts/...`); scripts that import TypeScript from a workspace package run via `tsx`. Every `scripts/` folder belongs to its project `tsconfig` (backend uses `tsconfig.build.json` for `src`-only builds). `.mjs` tool configs stay in ESLint's `allowDefaultProject`.
- **Committed generated outputs:** `projects/constants/dist/`, `projects/backend/openapi.yaml`, `projects/sdk/sdk-spec.yaml`, and `projects/sdk/src/claim-tree/claim-tree.vectors.ts` are regenerated by scripts and verified in CI; never hand-edit them. `projects/contracts/smart_contracts/artifacts/` and `projects/sdk/src/generated/` are gitignored (`codegen.ts` prepends `// @ts-nocheck`).

## Linting and exceptions

`eslint.config.base.mjs` enables `strictTypeChecked` (`projectService`), JSDoc (`publicOnly` on exports; SDK adds exported types and `@packageDocumentation`), `eslint-plugin-import` (ordering owned by `prettier-plugin-organize-imports`), `eslint-plugin-regexp`, `eslint-plugin-sonarjs`, `eslint-plugin-unicorn`, `eslint-comments` (every disable requires `-- <reason>`), `no-magic-numbers` on source trees, and size/complexity budgets (`complexity` 15, `max-depth` 4, `max-lines` 300, `max-lines-per-function` 200, `max-params` 5, `max-statements` 30, `max-nested-callbacks` 3). See [`eslint.config.base.mjs`](../eslint.config.base.mjs) and `projects/*/eslint.config.mjs` for the full rule list.

Non-obvious overrides and pinned choices:

| Area | Policy / exception |
| --- | --- |
| `contracts` `.algo.ts` | Outside Unicorn (AVM lacks JS stdlib); `max-lines`/`max-statements` off (ABI + bytecode size constrain methods). `Campaign.create` and `ClaimsVault.packBox` keep inline `max-params` exceptions because flat positional ABI/box args avoid struct bytecode and opcode overhead. |
| `contracts` simulator specs | Relax `no-unsafe-enum-assignment` and `no-unsafe-class-instance-assignment` for `algorand-typescript-testing` proxies. |
| `sdk` | `src/errors.ts`, `src/operations.ts`, `spec/declarations.ts`, and `claim-tree.vectors.ts` carry `max-lines` exceptions (taxonomy, operation registry, spec table, committed data); `createCampaign` keeps an inline `max-params` exception for its optional trailing options object. |
| Tests (`*.spec.ts(x)`) | `no-magic-numbers`, `no-empty-function`, and size budgets off; `@typescript-eslint/no-unsafe-type-assertion` and `@vitest/eslint-plugin` (pinned to 1.5.x until TypeScript 6) stay on. |
| `unicorn` | Pinned to v60 until ESLint 10 allows v80; `no-null`, `prefer-module`, `prefer-ternary` off. |
| `no-console` | Enabled in frontend, SDK, and backend `src/` (`frontend/src/lib/log.ts` and the dev-only `frontend/src/utils/devLogClient.ts` are exempt); CLI, scripts, and tests exempt. |
| `eslint-plugin-security` | Enabled on backend and CLI source (`detect-object-injection` off; `detect-non-literal-fs-filename` off in CLI for user-supplied paths). Frontend runs `eslint-plugin-no-unsanitized`. |
| Frontend React / a11y / Tailwind | `jsx-a11y` sets `label-has-associated-control` depth to 3 for settings toggle spans; `eslint-plugin-tailwindcss` points `cssConfigPath` at `src/styles/App.css` (handles class ordering instead of `prettier-plugin-tailwindcss`) and prefers `@theme` `rem` tokens over arbitrary values. |
| JSDoc formatting | `prettier-plugin-jsdoc` + `jsdoc/tag-lines` (`startLines: 1`) enforce one blank line before tags. |

## Comments, Markdown, and shell

- **Comments:** one line of prose, at most 200 characters, no step narration (`Here we`, `First,`, `Step N`); JSDoc `@param`/`@returns` tags may stack. Checked by `node projects/utils/scripts/check-comments.ts` (`--report` prints per-area counts).
- **Markdown:** `npx --yes markdownlint-cli2@0.23.2` (rules in [`.markdownlint-cli2.jsonc`](../.markdownlint-cli2.jsonc)) plus `npm run lint:docs --prefix projects/utils` (`@eslint/markdown` over fenced `ts`/`js` blocks in `docs/`, `README.md`, `AGENTS.md`, `projects/*/README.md`, and `.agents/skills/**/*.md`).
- **Shell scripts:** `shellcheck -x` on tracked `.sh`/`.bash` files; workflow `run:` blocks are checked by `actionlint`.

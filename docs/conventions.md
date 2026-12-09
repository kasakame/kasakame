# Conventions

Lint, format, and TypeScript compiler rules for every project. The shared ESLint
base lives at the repo root; each project keeps only its own file globs, globals,
ignores, and framework rules.

## Lint and format

- **Run per project.** `npm run lint` and `npm run format` run in each project.
  Prettier configuration is shared from `.prettierrc.json`.
- **Shared base.** `eslint.config.base.mjs` exports
  `createBaseConfig(projectDir, options)`, and every
  `projects/*/eslint.config.mjs` calls it. The base resolves `@eslint/js`,
  `typescript-eslint`, `eslint-plugin-jsdoc`, `eslint-plugin-import`,
  `eslint-config-prettier`, `globals`, and `eslint/config` from the project's own
  install, so the repo needs no root `node_modules`.
- **What the base owns.** Recommended JavaScript rules, `strictTypeChecked`,
  JSDoc, import safety, `eqeqeq`, the non-null assertion ban, unused-variable
  handling with `_`-prefixed arguments, and `eslint-config-prettier` last.
- **What each project owns.** File extensions, globals, ignore paths,
  `allowDefaultProject` entries, test-file globs and relaxations, test plugin
  registrations, extra rule blocks, and framework blocks.

## Project differences

| Project     | Specific overrides                                                                                                                                                                                                                                                                                                                                                                             |
| ----------- | -----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `contracts` | Algorand TypeScript sources, deploy and test scripts. Ignores `smart_contracts/artifacts/` and `.algokit/`. Tests keep the five common unsafe rules; the three simulator specs relax `no-unsafe-enum-assignment` and `no-unsafe-class-instance-assignment` because the simulator vendors its own enums and creates contracts through `ctx.contract.create`.                                    |
| `frontend`  | React, hooks, Fast Refresh, accessibility, and Tailwind rules on JSX/TSX. `src` gets browser and Node globals; scripts and config files get Node globals. Enables SonarJS. Test files include `.tsx` with typed mocks.                                                                                                                                                                         |
| `sdk`       | Published Node package. Ignores codegen output in `src/generated/`. Test relaxations cover `no-unsafe-return`, `no-unsafe-assignment`, and `src/**/test-fixtures.ts`.                                                                                                                                                                                                                          |
| `cli`       | Published Node package. Test relaxations cover `no-unsafe-assignment` and the `test/**/*.ts` helpers.                                                                                                                                                                                                                                                                                          |
| `backend`   | Fastify service. Ignores `migrations/`. Source and tests enforce `no-unsafe-type-assertion`; tests keep the other unsafe-rule relaxations. Enables SonarJS. `tsconfig.build.json` builds `src` without specs and `test-fixtures.ts`; coverage gates `src` except `index.ts`, `scripts/**`, and test fixtures.                                                                                  |
| `constants` | Published runtime values. Vitest with 100% coverage; enables SonarJS.                                                                                                                                                                                                                                                                                                                          |
| `utils`     | Private repo helpers: `release/`, `scripts/`, `work-tracking/`, and `testing/`. Vitest with 100% coverage over `program-hash.ts`, `testing/**`, `scripts/check-comments.ts`, and the pure work-tracking config/gh helpers; release and live-project CLIs are documented excludes. Uses the base config with SonarJS enabled.                                                                   |

## Code layout

The repository is one AlgoKit workspace with one package per concern. New code
goes in the package that owns the concept, and each package exposes its API from
one entry point. The import zones, naming rules, and budgets are enforced by the
lint config; this section is the canonical map and the move/split playbook. The
zones and naming were introduced in #504 and recorded here for #508.

### Ownership

| Package     | Owns                                                                           | Public surface                                                           |
| ----------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| `contracts` | Campaign, ClaimsVault, and Registry programs; deploy, demo, and LocalNet tests | `smart_contracts/*/contract.algo.ts`; ARC-56 artifacts are generated     |
| `constants` | Protocol, fee, and AVM values                                                  | `src/index.ts`; `@kasakame/constants/source` for the Puya compiler       |
| `sdk`       | Claim-tree math, campaign reads, and transaction assembly                      | `src/index.ts`; generated clients only through `chain/clients.ts`        |
| `frontend`  | UI, view model, wallet flow, and the optional backend client                   | `src/Home.tsx`; feature barrels under `src/features/*/index.ts`          |
| `cli`       | Escape-hatch refund, withdraw, claim, delete, and vault cleanup by app ID      | `src/index.ts`                                                           |
| `backend`   | Optional Fastify + Postgres auth, profiles, settings, and uploads              | `src/index.ts`; `app.ts` composes the service                            |

SDK runtime metadata imports go through `events.ts`, `codes.ts`, and `operations.ts`; spec declarations live under `spec/`.
| `utils`     | Private repo-local and test helpers; never published                           | `.` (`program-hash.ts`) and `./testing`                                  |
| `docs`      | Technical docs and this layout contract                                        | `docs/`                                                                  |
| `.agents/skills` | Repository workflow, testing, and structure skills for AI agents          | `.agents/skills/<name>/SKILL.md`                                         |

### Folder maps

Specs stay beside their source and are omitted from the trees for brevity.

#### Frontend

```text
projects/frontend/src/
├── App.tsx, Home.tsx, main.tsx
├── features/
│   ├── account/       Profile.tsx, Settings.tsx, useProfile.ts, useSettings.ts, index.ts
│   ├── layout/        Nav.tsx, Footer.tsx, index.ts
│   └── campaigns/
│       ├── index.ts
│       ├── browse/    CampaignList.tsx
│       ├── create/    CreateCampaignForm.tsx, useCreateCampaign.ts
│       ├── detail/    CampaignDetail.tsx, CampaignActions.tsx, CampaignSummary.tsx,
│       │              ConfirmationLine.tsx, DeleteSection.tsx, DeletedCampaign.tsx,
│       │              PledgeForm.tsx, PledgeSpendList.tsx, useCampaignDetail.ts
│       ├── pledges/   MyPledges.tsx
│       └── shared/    CampaignCard.tsx, CampaignImage.tsx, metadata.ts, useCampaignMetadata.ts
├── lib/               backend/, algorand.ts, campaign.ts, claimtree.ts, format.ts,
│                      log.ts, transaction.ts, wallets.ts
├── components/        ConnectWallet.tsx, Account.tsx, ErrorBoundary.tsx
├── utils/             ellipseAddress.ts, network/, orEmpty.ts
├── interfaces/        network.ts
├── styles/            App.css
└── test/              campaign.ts, fetch.ts, required.ts, setup.ts, wallet.ts
```

#### Backend

```text
projects/backend/src/
├── app.ts             Fastify composer and route registration
├── index.ts           Process entry
├── db.ts              Postgres access
├── http.ts            Shared HTTP helpers
├── test-fixtures.ts   Shared auth test helpers
├── auth/              challenge.ts, routes.ts, token.ts, verify.ts, config.ts
├── profiles/          routes.ts, store.ts
└── uploads/           pinata.ts, routes.ts
```

`migrations/` sits at the package root and is ignored by ESLint because
`node-pg-migrate` records applied file names.

#### SDK

```text
projects/sdk/
├── sdk-spec.yaml      Generated public spec; npm run spec:check keeps it current
├── spec/
│   ├── declarations.ts  Spec-only per-operation errors, contract refs, roles
│   └── public-api.ts     Spec-only public role registry
├── scripts/          codegen.ts (ARC-56 clients), spec.ts (sdk-spec.yaml), generate-claimtree-vectors.ts
└── src/
    ├── index.ts
    ├── events.ts       Event catalog: EVENTS, SdkEventName, event types
    ├── codes.ts        Code maps and types, CONTRACT_CODES, SDK_ERROR_CODES
    ├── operations.ts   Operation constants, OPERATIONS, operation types
    ├── errors.ts       SdkError, lookup table, matcher, classifier
    ├── campaigns/      decode.ts, view.ts, header.ts, discovery.ts, read.ts, cache.ts, index.ts
    ├── chain/          clients.ts, bytes.ts, selectors.ts, clock.ts, indexer.ts, reads.ts,
    │                   failure-log.ts, fees.ts, vault.ts, verify.ts
    ├── claim-tree/     tree.ts, proof.ts, fees.ts, claim-tree.vectors.ts, index.ts
    │   └── indexer/    events.ts, load.ts, cache.ts, index.ts
    ├── transactions/   submit.ts, create.ts, register.ts, pledge.ts, refund.ts, claim.ts, delete.ts,
    │                   cleanup.ts, confirmation.ts, write-log.ts, index.ts
    ├── runtime/        config.ts, log.ts, specs-version.ts
    └── generated/      Gitignored codegen output; production imports go through `chain/clients.ts`,
                        `codes.ts`, and `errors.ts`
```

`projects/sdk/scripts/` holds `codegen.ts`, which generates the ARC-56 clients and contract error data, `spec.ts`, which generates `sdk-spec.yaml` from the public surface and vocabulary tables, and `generate-claimtree-vectors.ts`, which regenerates the committed claim-tree vectors. The `spec/` folder is not built or shipped. The committed spec is generated, never edited by hand: run `npm run spec:report`, and `npm run spec:check` fails when it is stale.

#### CLI

```text
projects/cli/src/
├── index.ts           Process entry
├── options.ts         Shared CliOptions and command/network/signer types
├── app/               run.ts, parse.ts, usage.ts, network.ts
├── commands/          one module per command, index.ts, test-fixtures.ts
│   └── shared/        error-messages.ts, format.ts, leaves.ts, lookup.ts, vault.ts
└── auth/              open-session.ts, mnemonic/, wallet/
```

The LocalNet lane lives in `projects/cli/test/` as `NN-*.test.ts`.

#### Contracts

```text
projects/contracts/
├── smart_contracts/   campaign/, claimsvault/, registry/ (contract.algo.ts + specs)
├── deploy/            deployer.ts, registry.ts, claimsvault.ts, refund-window.ts, index.ts
├── scripts/           advance-time.ts, fund-account.ts, demo/, packaging/
├── test/              NN-*.test.ts, utils/, formulas.spec.ts, size-budget.spec.ts
└── smart_contracts/artifacts/   Generated TEAL, ARC-32/56 specs, and clients
```

#### Utils and constants

```text
projects/utils/
├── program-hash.ts    `.` entry
├── testing/           `./testing` entry
│   └── claim-tree/    shared reference oracle and property suite
├── scripts/           check-comments.ts and repo scripts
├── release/           packaging/, publish/, smoke/
└── work-tracking/     create-issue.ts, check-issue.ts, config.ts, and helpers

projects/constants/
├── src/index.ts       Only source file
└── dist/              Committed build output for file-dependency consumers
```

### Import boundaries

The zones are enforced by `import/no-restricted-paths` with the TypeScript
resolver, so `.js` specifiers resolve to their `.ts`/`.tsx` sources.

- Frontend `lib`, `components`, and `utils` do not import `features`.
  `Home.tsx` composes feature barrels; a feature imports shared layers.
- A feature imports another feature only through
  `features/<domain>/index.ts`.
- SDK production code imports generated clients only through `chain/clients.ts`
  and generated contract error data only through `src/codes.ts` and
  `src/errors.ts`.
- `src/events.ts` owns the event catalog and the `SdkEventName` union. It imports
  nobody in the SDK.
- `src/codes.ts` owns the code maps, types, sorted lists, contract symbols, and
  contract-code adapters. It imports only the generated contract error data.
- `src/errors.ts` sits below `operations`, `runtime`, and `chain`; it owns the
  error behavior, lookup table, and classifier and imports the code maps from
  `src/codes.ts`.
- `src/operations.ts` sits below `runtime` and `chain`; it owns one constant per
  operation, the `OPERATIONS` table, kinds, events, and entry types.
- `events` and `codes` are the lowest SDK modules: `operations` imports events,
  `errors` imports codes, `runtime` imports `errors`, and `chain` imports
  `codes`, `errors`, `operations`, and `runtime`. `transactions/` sits above
  `chain/` and `claim-tree/`. `runtime/` and `chain/` do not import `claim-tree/`,
  `campaigns/`, or `transactions/`; `claim-tree/` and `campaigns/` do not import
  `transactions/`.
- `spec/` imports `src` for types and values; `src` never imports `spec/`. The
  spec folder is not built or shipped.
- The CLI direction is `app -> commands -> auth`; `src/options.ts` is the shared
  type module below all three.
- Backend `auth`, `profiles`, and `uploads` do not import the `app.ts` composer.
- Contract source does not import `deploy`, `scripts`, or `test`.
- Package imports use the package entry point or a documented subpath. Imports
  into `@kasakame/*/src/` or `@kasakame/*/dist/` are blocked;
  `@kasakame/constants/source` and `@kasakame/utils/testing` are the public
  subpaths.

### Naming

| Item                   | Rule                                                                      |
| ---------------------- | ------------------------------------------------------------------------- |
| Frontend components    | PascalCase `.tsx`; `main.tsx` is the Vite entry                           |
| Frontend modules/hooks | camelCase `.ts`; hooks start with `use`                                   |
| Frontend specs         | `*.spec.ts(x)` beside the source                                          |
| Node package modules   | kebab-case `.ts` (SDK, CLI, backend, contracts, utils)                    |
| Backend identifiers    | camelCase functions and variables                                         |
| Contract programs      | `contract.algo.ts`                                                        |
| LocalNet suites        | `test/NN-*.test.ts`                                                       |
| Offline specs          | `*.spec.ts(x)`; no numeric prefix                                         |
| Folders                | kebab-case; `smart_contracts/` is snake_case                              |
| Constants              | `UPPER_SNAKE_CASE` for protocol values                                    |
| Specs and fixtures     | `*.spec.ts(x)` and `test-fixtures.ts`; move them with the code they serve |

Backend file names follow the Node kebab-case rule; backend functions and
variables are camelCase.

`eslint-plugin-check-file` enforces the case rules, the `NN-*` test prefix, and
the folder names. Only LocalNet suites carry the `NN-` prefix; offline specs are
unnumbered. The `use*` prefix stays a documented convention because the rule
sees file names, not exports. `*.d.ts` files are outside the filename rule.

### Constants are one file

`projects/constants/src/index.ts` is the only source file. Puya does not consume
re-export declarations from `@kasakame/constants/source`, so the file uses direct
`export const` declarations. `dist` is committed so consumers can install the
package without a build step. Splitting constants needs multiple source entry
points or an explicit size exception.

### Published packages

`projects/constants`, `projects/contracts`, `projects/sdk`, and `projects/cli`
publish to npm. Each README uses the same shape: a title and one-line
description, `## Install` with the Node requirement and peer dependencies,
package-specific usage, `## Documentation` links, and a `## License` footer
(`MIT. See [LICENSE](.../projects/<package>/LICENSE).`). Repository status, work
tracking, and contributor instructions stay in the root README or `docs/`.

Each package declares `author`, `description`, `keywords`, `license`,
`repository.directory`, `homepage`, `bugs`, `engines`,
`publishConfig.access: public`, and a `files` allowlist. The LICENSE files are
identical. The release workflows pack and smoke-test the tarballs.

### Split, move, and deduplicate

Find the owner first. Search the package and its shared helpers; reuse, extend,
or move the existing implementation. A second copy is a bug.

Share at the lowest owner. Code used by two packages belongs to the lowest
package that can own it, not to one consumer.

Folder = concern, file = concept. Split by operation (`create`, `refund`) rather
than by technical layer (`builders`, `senders`).

Move in slices. Rename the file to its role in the new home, move the tests and
fixtures with it, and update imports, config, CI, and docs in the same change.
Keep the tree green at every step, and keep structural moves separate from
behavior changes.

Keep one public surface. Export the package or feature API from one entry point
and pin it with a test. Generated code is reached through one adapter, never
imported across the tree.

Tests travel with the code. Unit specs sit next to the module, integration tests
sit in the project's test folder, and fixtures move with the code they serve.

Delete before adding. When a boundary moves, remove the wrapper or duplicate it
replaced. Update this section and the area doc in the same PR when a folder or
entry point changes.

## Type-aware linting

`typescript-eslint` runs the `strictTypeChecked` preset through
`projectService`, so `no-floating-promises`, `no-misused-promises`,
`no-unnecessary-condition`, and the `no-unsafe-*` family use full type
information.

- **`tsconfigRootDir` is the project directory.** The base sets it from the
  `projectDir` argument, so editors and CI resolve the same project.
- **`allowDefaultProject` lists tool config files that no tsconfig includes.**
  It covers `eslint.config.mjs` and the Vitest configs. The Vitest setup files are
  included in their project tsconfigs and lint with type information. A Vite
  config that has its own tsconfig stays in that project.
- **Test files opt into Vitest globals and only the relaxations they need.**
  The base adds the Vitest globals to the test globs each project passes, enables
  `@typescript-eslint/no-unsafe-type-assertion`, and turns `no-empty-function`
  off because empty mock bodies are intentional. `contracts` relaxes the two
  simulator rules only in `smart_contracts/**/*.algo.spec.ts`; the other
  projects keep the strict unsafe rules with typed mocks. Two LocalNet files
  carry a reasoned `no-conditional-in-test` exception for the ladder reset and
  the forged-path shape.
- **Test files run the Vitest recommended rules.** `@vitest/eslint-plugin` 1.5.4
  checks focused and disabled tests, missing assertions, conditional tests, and
  duplicate titles. The base raises `no-conditional-tests`,
  `no-conditional-in-test`, `no-conditional-expect`, and `prefer-strict-equal`
  for each project's test glob. `frontend`, `backend`, `sdk`, `cli`, and `utils`
  also raise `require-mock-type-parameters`, so every `vi.fn` declares its
  signature. The
  version is pinned until the TypeScript 6 upgrade; 1.6 requires TypeScript 6.
  Contract tests pass `assertFunctionNames` for the shared flow helpers, and the
  CLI passes the `expectCli*` helpers. `utils` scopes the rules to
  `testing/claim-tree/**/*.spec.ts`; the older specs are tracked in #783.
- **Tests name their data.** Protocol bounds and shared values come from
  `@kasakame/constants`, including the rejected `MAX + 1` / `MIN - 1` boundary
  cases. Repeated fixture values that are not protocol constants (app IDs,
  pledge amounts) get a local named constant when the name clarifies the
  scenario. `no-magic-numbers` stays off in test globs because tables and
  fixtures are data.
- **Generated files stay out of the program.** `contracts` excludes
  `smart_contracts/artifacts` from `tsc` and ESLint. `sdk` ignores `src/generated/`
  and `scripts/codegen.ts` prepends `// @ts-nocheck` to the clients because the
  SDK imports them.
- **Committed generated outputs are checked.** `projects/constants/dist`,
  `projects/sdk/sdk-spec.yaml`, and
  `projects/sdk/src/claim-tree/claim-tree.vectors.ts` are generated and
  committed. Rebuild or regenerate them with the package command; never edit
  them by hand. `spec:check` keeps the SDK spec current, and `check-sdk`
  regenerates the claim-tree vectors.

## Scripts and config files

Executable scripts use TypeScript and run with Node 24 type stripping, for
example `node scripts/codegen.ts` or `node scripts/mint-token.ts`. Scripts that
import TypeScript from a workspace package run with `tsx`, because Node type
stripping does not cover `node_modules`. Every
`scripts/` folder, including `projects/contracts/scripts/packaging/`, belongs to
its project `tsconfig`, so ESLint type-checks it. The backend keeps its build
output layout with `tsconfig.build.json`, which includes `src` while the main
`tsconfig.json` adds `scripts`. Backend migrations keep their `.cjs` names because
node-pg-migrate records applied filenames; ESLint ignores that folder.

`.mjs` remains for tool config files such as `eslint.config.mjs`. These files are
listed in `allowDefaultProject` and linted without a full project.

## TypeScript compiler

Every project enables `strict`, `noUnusedLocals`, `noUnusedParameters`,
`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`,
`noFallthroughCasesInSwitch`, `noImplicitReturns`,
`forceConsistentCasingInFileNames`, and `skipLibCheck`.
The frontend enables `jsx: react-jsx`; `backend`, `sdk`, and `cli` use NodeNext
modules.

- **`verbatimModuleSyntax` is on in `contracts`, `constants`, and `utils`.**
  Type-only imports must be written `import type`. The other projects rely on
  `@typescript-eslint/consistent-type-imports`.
- **`allowImportingTsExtensions` is on in `utils`.** The Node-run scripts import
  TypeScript files by extension.
- **Unused code is caught twice.** `tsc --noEmit` catches unused locals and
  parameters, and ESLint repeats the check with the `_` argument exception.
- **`noImplicitOverride` applies everywhere.** Mark any member that overrides a
  base-class member with `override` (for example, `override render()` in
  `ErrorBoundary`).
- **`noUncheckedIndexedAccess` applies everywhere.** `arr[i]` and record access
  yield `T | undefined`; add a guard, default, or optional chain before use.
- **`exactOptionalPropertyTypes` applies everywhere.** An optional property means
  "may be absent", not "`T | undefined`". Declare genuinely undefined fields as
  `T | undefined`.

## Rules

- **Cheap safety rails.** `eqeqeq` requires `===`/`!==`.
  `@typescript-eslint/no-non-null-assertion` bans `!`, and an unused
  `eslint-disable` directive fails the lint.
- **Switches and sorts are checked.** `switch-exhaustiveness-check` treats a
  `default` clause as covering the remaining union members, so a switch without a
  default names every case. `require-array-sort-compare` requires a comparator on
  non-string arrays.
- **Small correctness rails.** Core rules with no current hits catch specific
  mistakes: `array-callback-return`, `no-alert`, `no-multi-assign`,
  `no-new-wrappers`, `no-object-constructor`, `no-proto`, `no-return-assign`,
  `no-script-url`, `no-template-curly-in-string`, `no-unassigned-vars`,
  `no-unmodified-loop-condition`, `no-unreachable-loop`, `no-useless-assignment`,
  `no-useless-call`, `no-warning-comments`, `prefer-object-has-own`,
  `prefer-regex-literals`, `radix`, and `no-restricted-globals` for
  `isNaN`/`isFinite`.
- **Small safety rules catch error and nullability mistakes.**
  `no-shadow`, `preserve-caught-error`, `prefer-nullish-coalescing`,
  `no-promise-executor-return`, `require-atomic-updates`, `no-param-reassign`,
  `no-new-func`, and `prefer-optional-chain` run repo-wide. The targeted
  exceptions are the dynamic-import shim in `deploy/deployer.ts`, the
  empty-string fallbacks for the mnemonic and test log level, and the
  request/global session assignments the atomic-updates rule cannot model.
- **Numeric literals are named in source.** `@typescript-eslint/no-magic-numbers`
  runs on `contracts` sources, the `src` trees of `sdk`, `cli`, `frontend`, and
  `backend`, and `utils/testing`. The allowlist covers `0`, `1`, `-1` (number and
  bigint forms), array indexes, default values, enums, numeric literal types,
  readonly class properties, and type indexes. Tests, scripts, configs, and
  `projects/constants/src/index.ts` are exempt: their literals are test data or
  the protocol values themselves. Protocol sizes use the shared constants where
  installed; other domain values are named module constants.
- **Type rails.** `consistent-type-assertions` bans `{ ... } as T`;
  `no-restricted-types` bans the `object` type; `prefer-readonly` marks stable
  fields; `no-unused-private-class-members` removes dead fields;
  `no-confusing-non-null-assertion` catches `!` in comparisons;
  `ban-tslint-comment`, `prefer-enum-initializers`, and `no-useless-empty-export`
  remove leftovers. `no-loop-func` rejects closures in loops that capture a
  mutable variable. `no-empty-function` runs on source and is off in the test
  globs, where empty mocks are intentional. Empty catch blocks fail even when
  they contain only a comment; name the expected error or add a reasoned
  exception.
- **Source follows one style.** Object shapes use `interface`; unions and aliases
  use `type`; names are PascalCase with no `I` prefix. Source enforces
  `array-type` (`T[]`), `consistent-type-definitions`, `consistent-type-exports`,
  `consistent-generic-constructors`, `consistent-indexed-object-style` (`Record`),
  `method-signature-style` (property signatures), `prefer-for-of`,
  `prefer-includes`, `prefer-string-starts-ends-with`, `prefer-destructuring`,
  `prefer-template`, `no-negated-condition`, `no-nested-ternary`,
  `no-unneeded-ternary`, `no-else-return`, `no-lonely-if`, `object-shorthand`,
  `logical-assignment-operators`, the useless-* family, `no-implicit-coercion`,
  `no-inferrable-types`, `no-import-type-side-effects`, and
  `jsdoc/require-description`. Tests use the same style; the size budgets and
  `no-magic-numbers` stay off there for test data and table-driven cases, and
  `no-empty-function` stays off for intentional mocks. Contract `.algo.ts`
  sources follow the same style; `ClaimsVault.packBox` keeps a documented inline
  `max-params` exception because a `VaultBox` struct parameter adds 51 ops to
  `credit` and overruns the cap-scale pledge guard.
- **Void callbacks return nothing.** `strict-void-return` rejects callbacks that
  return a value or promise where a `void` function is expected; use `void` for
  fire-and-forget work or a block. It complements `no-misused-promises`.
- **Node projects use `eslint-plugin-n`.** `cli`, `backend`, `sdk`, and `utils`
  enable `no-deprecated-api`, `no-unpublished-import`, and
  `no-extraneous-import`; `no-missing-import` stays off because `tsc` resolves
  modules. `no-process-exit` is on except for the CLI entry point; `no-sync` is
  on for SDK and backend source and off for the CLI startup/session I/O and the
  utils scripts, where synchronous work is deliberate.
- **Unicorn rules modernize common APIs.** `eslint-plugin-unicorn` 60 is pinned
  until the ESLint 10 upgrade allows v80. The selected rules cover Node protocol
  imports, `forEach`, redundant `undefined`, typed errors, `Set`/`Map` lookups,
  array find/some, string `slice`/`replaceAll`/trim methods, number properties,
  built-in `instanceof`, array construction, `globalThis`, `Date.now`,
  structured clone, join separators, useless spreads, promise resolve/reject,
  abusive disable comments, export-from barrels, and single-promise
  `Promise.all`/`race`/`any` wrappers. `no-null`, `prefer-module`, and
  `prefer-ternary` stay off.
  `no-useless-undefined` checks variable and return positions but not arguments
  or arrow results, where TypeScript signatures need an explicit `undefined`.
  Contract `.algo.ts` files stay outside the Unicorn scope because its
  suggestions target JavaScript APIs Puya does not implement.
- **The frontend adds React 18 and Fast Refresh rules.** On JSX/TSX,
  `eslint-plugin-react` enables `jsx-fragments`, `jsx-no-script-url`,
  `no-array-index-key`, `no-danger`, `no-namespace`,
  `no-unstable-nested-components`, `self-closing-comp`, and
  `void-dom-elements-no-children` on top of the recommended set.
  `eslint-plugin-react-refresh` requires files to export components only (with
  constant exports allowed) so Vite Fast Refresh keeps working.
  `jsx-no-leaked-render` stays off: its remaining guards are strings, objects,
  or booleans whose falsy values render nothing. `react/no-multi-comp` runs on
  source and is off in specs, which define several fixture components;
  `react/jsx-max-depth` caps JSX nesting at 6. `@eslint-react` 5.30 requires
  ESLint 10 while the repo runs ESLint 9, and its recommended preset duplicates
  these rules and includes React Compiler rules the project does not use, so it
  is not adopted.
- **Security rules cover Node hazards and DOM sinks.** `backend` and the `cli`
  run `eslint-plugin-security` on source for unsafe regexes, dynamic
  `RegExp`/`require`/`fs` paths, `eval`, child processes, weak randomness,
  timing comparisons, and Trojan Source characters. `detect-object-injection`
  is off because all six hits are array indexes or fixed field lists;
  `detect-non-literal-fs-filename` is off in the CLI because its four hits are
  the session and mnemonic paths the user names; one timing-attack false
  positive carries an inline reason. The frontend runs
  `eslint-plugin-no-unsanitized` (`method` and `property`) and has no findings.
- **Imports follow the layer boundaries.** `import/no-restricted-paths` with
  `eslint-import-resolver-typescript` enforces the zones in
  [Code layout](#import-boundaries). Imports into a `@kasakame/*` package's
  `src/` or `dist/` are blocked. `@kasakame/constants/source` is allowed only in
  `smart_contracts/**/*.algo.ts` for the Puya compiler and the release smoke
  helper; every Node consumer imports `@kasakame/constants`.
  `@kasakame/utils/testing` remains a public subpath.
- **File and folder names follow the owning layer.** `check-file` enforces the
  naming table in [Code layout](#naming), including the `test/NN-*.test.ts`
  prefix and the folder names. The `use*` hook prefix stays a documented
  convention because the rule sees file names, not exports.
- **Fenced TypeScript and JavaScript blocks are linted.** `npm run lint:docs
--prefix projects/utils` processes `docs/**/*.md`, the root `README.md`, and
  every `projects/*/README.md` with `@eslint/markdown`, then applies the
  non-type-checked `typescript-eslint` recommended rules to `ts` blocks and the
  ESLint recommended rules to `js` blocks. Unused variables and `no-undef` are
  off because snippets are fragments. Prose stays with markdownlint.
- **Regular expressions are Unicode-aware.** `require-unicode-regexp` requires
  the `u` flag on every regex literal and `RegExp` construction; use `v` only
  when the pattern needs Unicode set notation. The flag turns silent escape
  mistakes into parse errors.
- **Double assertions are banned.** `no-restricted-syntax` rejects
  `x as unknown as T`; validate the value or add a type guard. Existing test
  doubles and simulator bridges carry a one-line reason; new double assertions
  fail until justified.
- **Assertions are validated.** `no-unsafe-type-assertion` rejects `as` casts
  that narrow `any` or `unknown` in every source tree and every test glob. Tests
  use typed mocks, type guards, and `assert`; simulator and generated-artifact
  boundaries carry a one-line reason.
- **Library source logs through its logger.** `no-console` rejects `console.*`
  in the frontend, SDK, and backend `src`. `frontend/src/lib/log.ts` is the only
  exception because it implements the logger; the CLI and scripts stay exempt
  because the console is their output, and tests stay exempt.
- **Regular expressions are checked.** `eslint-plugin-regexp` 3.3.3 runs its
  recommended flat config in every project. Unused capture groups become
  non-capturing, negated classes use the shortest escape, and invalid or
  inefficient patterns fail lint; the compiler only validates syntax.
- **Imports are checked.** `eslint-plugin-import` enforces duplicate and named-default
  safety, top-level type specifiers (`consistent-type-specifier-style`), first-import
  placement, no absolute or relative-package paths, no self-imports or useless path
  segments, no AMD/CommonJS/dynamic require, and a three-step cycle check.
  Resolution rules such as `no-unresolved` stay off: `tsc --noEmit` validates
  module resolution, and the default node resolver cannot read exports-only
  packages. Import **ordering** belongs to `prettier-plugin-organize-imports`,
  not an ESLint rule, so the formatter and linter agree.
- **SonarJS runs a curated set.** `eslint-plugin-sonarjs` 4.2.3 runs in
  `contracts`, `sdk`, `cli`, `frontend`, `backend`, `utils`, and `constants` with
  duplication and structure checks: `no-identical-functions`,
  `no-duplicated-branches`, `no-all-duplicated-branches`,
  `no-identical-conditions`, `no-identical-expressions`, `no-collapsible-if`,
  `no-element-overwrite`, `no-extra-arguments`, `no-ignored-return`,
  `no-unthrown-error`, `no-commented-code`, `no-unused-collection`,
  `prefer-immediate-return`, `prefer-single-boolean-return`,
  `cognitive-complexity` at 15, and `no-nested-functions` at 5. Source, tests,
  and scripts run the same set; the functions that exceeded the thresholds were
  split instead of suppressed. `no-clear-text-protocols`, `function-return-type`,
  and `super-linear-regex` stay off for the localhost, React component, and
  `/0+$/` false positives.
- **Source size budgets keep functions reviewable.** Source enforces
  `complexity` at 15, `max-depth` at 4, `max-lines` at 300 code lines,
  `max-lines-per-function` at 200 code lines, `max-params` at 5,
  `max-statements` at 30, and `max-nested-callbacks` at 3. Line counts skip
  blank lines and comments. Tests and `**/scripts/**` tooling stay outside the
  budgets; `smart_contracts/**/*.algo.ts` keeps `max-lines` and `max-statements`
  off because the ABI and the pinned compiled size constrain those methods.
  `max-params`, `max-lines-per-function`, `complexity`, `max-depth`, and
  `max-nested-callbacks` apply to contract source. `ClaimsVault.packBox` carries
  a measured inline exception: a struct parameter adds 51 ops to `credit` and
  overruns the cap-scale pledge guard.
  `claim-tree.vectors.ts` keeps `max-lines` off because it is committed
  differential data. `max-params` stays at 5 and `max-depth` at 4:
  both current trees fit, and raising them hides call-site and nesting problems.
  `chain/failure-log.ts` and `transactions/submit.ts` keep logging and the retry
  wrapper; `src/errors.ts` carries the taxonomy and classifier with a
  `max-lines` exception. The tightening split `Profile` and `Settings` into
  hooks, extracted `CampaignActions`, moved SDK create
  validation/registration into helpers, and split the CLI leaf-spend loop and
  the work-tracking config checks.
- **Runtime code declares its boundaries and packages.** `sdk`, `cli`, and
  `constants` enforce `explicit-module-boundary-types` and
  `no-extraneous-dependencies` on `src`; `backend` enforces both, and `frontend`
  enforces `no-extraneous-dependencies`, excluding specs, fixtures, and test
  helpers.
- **ESLint directives need a reason.** `@eslint-community/eslint-plugin-eslint-comments`
  runs in every project through the base config. It bans blanket and duplicate
  disables, unused enables, and requires a description after `--` on every
  directive.
- **JSDoc is required on public and exported declarations.**
  `eslint-plugin-jsdoc` runs the `flat/recommended-typescript-error` preset.
  `require-jsdoc` covers exported functions and classes in every project, and
  `require-returns` uses the same `publicOnly` scope. The SDK config adds
  exported interfaces, type aliases, and enums, plus a `@packageDocumentation`
  block on `src/index.ts` enforced by `require-file-overview`. `check-tag-names`
  allows the package tag. Document `@param`/`@returns` in the surrounding style.
- **JSDoc is formatted by Prettier.** `prettier-plugin-jsdoc` inserts one blank
  line between the description and the first tag, and `jsdoc/tag-lines` uses
  `startLines: 1` to match.

## Frontend rules

React rules run on JSX/TSX only. The config enables `react-hooks/rules-of-hooks`
and `react-hooks/exhaustive-deps` at `error` and turns off
`react/prop-types` and `react/react-in-jsx-scope` because the components are typed
and use the new JSX transform. `react/button-has-type` requires an explicit
`type` so a button inside a form cannot submit accidentally. The config skips
the React Compiler rules because the frontend does not use the compiler.

**Accessibility rules run on every TSX file.** `eslint-plugin-jsx-a11y` 6.10.2
runs its recommended flat config at `error`. The only override raises
`label-has-associated-control` to depth 3 because the settings toggle rows wrap
their visible text in two layout spans. The profile address is a `span`, each
settings toggle is one `label` around its text and control, and the theme group
label is a `span`; the radios keep their own labels.

**Tailwind classes are linted on `**/*.tsx`.** `eslint-plugin-tailwindcss` points
`cssConfigPath` at the v4 stylesheet (`src/styles/App.css`), so custom `@theme`
colors resolve instead of reading as typos. Enabled rules:
`classnames-order`, `no-contradicting-classname`, `no-custom-classname`,
`enforces-shorthand`, `no-unnecessary-arbitrary-value`,
`enforces-canonical-classname`, `enforces-negative-arbitrary-values`, and
`important-modifier-suffix`, all at `error` and autofixable with
`npm run lint:fix`. Class **ordering** lives here; the official
`prettier-plugin-tailwindcss` conflicts with the shared formatter plugins, so it
is not installed.

Sizes live in the theme, in rem. Repeated values become `@theme` tokens
(`--text-badge`, `--tracking-label`, `--width-modal`, and others) instead of
arbitrary values. Sizing uses `rem` so it follows the user's font-size settings,
with `px` for deliberate fixed geometry such as 1px hairlines and `em` where
sizing stays relative to the element. `no-unnecessary-arbitrary-value` enforces
the convertible cases. The remaining arbitrary values
(`grid-cols-[repeat(...)]`, `content-['']`, `font-[inherit]`) have no scale
equivalent and stay. `no-arbitrary-value` stays off because it has no whitelist
and would ban those legitimate cases.

**Test files run the Vitest and Testing Library rules.** `@vitest/eslint-plugin`
1.5.4 adds title, focus, conditional-test, typed-mock, and strict-equality
checks, and `eslint-plugin-testing-library` 7.16.3
runs its `flat/react` set on `*.spec.ts`/`*.spec.tsx`. Two documented exceptions
remain: the campaign card checks an invisible layout-only placeholder through the
render container, and the logger spec disables `no-debugging-utils` because it
tests the debug channel itself.

## Comments, Markdown, and shell

- **Comments carry one line of prose.** One line is enough. If it needs two,
  reconsider whether it is needed at all. Consecutive `//`/`#` comments and block
  comments stay on one line and at most 200 characters; JSDoc
  `@param`/`@returns` tags may stack. Run
  `node projects/utils/scripts/check-comments.ts` from the repo root, or
  `npm run check:comments` in `projects/utils`; `--report` prints the per-area
  baseline. Generated output and commented-out config assignments (`# KEY=`) are
  skipped. The checker also flags step narration (`Here we`, `Now we`, `First,`,
  `Step N`, `Let's`) in prose comments; JSDoc, directives, and an exact allowlist
  for genuine labels are exempt.
- **Markdown is linted too.** Run `npx --yes markdownlint-cli2@0.23.2` from the
  repo root to lint every `*.md` file; add `--fix` to autofix. Rules, globs, and
  ignores live in `.markdownlint-cli2.jsonc`, shared with the VS Code extension.
  The version is pinned in the command; the repo has no root `package.json`.
- **Shell scripts are linted repo-wide.** Run
  `git ls-files -z '*.sh' '*.bash' | xargs -0 -r shellcheck` (needs `shellcheck`
  installed) to check every tracked `.sh`/`.bash` file. Workflow `run:` blocks are
  checked by actionlint's bundled ShellCheck.

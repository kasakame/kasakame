---
name: kasakame-structure
description: "Use only in the kasakame/kasakame repository, before adding, moving, splitting, renaming, or deduplicating source files or folders, adding a package or entry point, or reviewing a change that affects the layout. Carries the owner decision, per-package folder map, naming, import boundaries, and the move checklist. Load with kasakame-workflow for the issue, branch, and PR steps."
---

# KasaKame structure

This skill holds the KasaKame paths and decisions. The canonical map is `docs/conventions.md#code-layout`; it records the #504 zones and the #508 layout decisions. Read the repo `AGENTS.md` and the area docs before moving code: `docs/frontend.md`, `docs/sdk.md`, `docs/cli.md`, and `docs/conventions.md`.

## The rule

A package, folder, or file exists only when it owns one concept. Find the owner before
adding code; add a layer only when the boundary is real.

## Ownership

| Concept | Home |
| --- | --- |
| On-chain logic | `projects/contracts/smart_contracts/<name>/contract.algo.ts` |
| Deploy code and config | `projects/contracts/deploy/` |
| Package-only scripts | `<package>/scripts/<area>/` |
| Repo-wide tooling | `projects/utils/<subsystem>/` |
| Protocol values and ABI constants | `projects/constants/src/index.ts` |
| Protocol logic, chain reads, transaction assembly | `projects/sdk/src/<domain>/` |
| Contract-only test helpers | `projects/contracts/test/utils/` |
| Generic LocalNet helpers | `projects/utils/testing/` |
| Shared claim-tree reference oracle | `projects/utils/testing/claim-tree/` |
| Frontend protocol logic | `projects/sdk`, re-exported through `projects/frontend/src/lib/` |
| Shared UI | `projects/frontend/src/components/` |
| Domain UI and hooks | `projects/frontend/src/features/<domain>/` |
| Frontend adapters and singletons | `projects/frontend/src/lib/` |
| Optional backend client | `projects/frontend/src/lib/backend/` |
| Backend auth, profiles, and uploads | `projects/backend/src/<concern>/` |
| Backend composition and shared HTTP | `projects/backend/src/app.ts`, `db.ts`, `http.ts` |

Rules:

- The repo root holds workspace config, docs, and `.github/`; every runnable thing belongs
  to a project. There is no root `scripts/` or root `package.json`.
- Published packages keep runtime helpers local. `projects/utils` is private, a dev
  dependency, and never shipped; the packed `files` of a published package must not import
  it.
- Generated output is gitignored: `projects/contracts/smart_contracts/artifacts/` and
  `projects/sdk/src/generated/`. Regenerate; never edit or commit.
- The feature barrel is the composition seam: `features/<domain>/index.ts` is what the app
  shell and other features import.

## Folder map

- Contracts: `smart_contracts/<contract>/contract.algo.ts` plus `contract.algo.spec.ts`;
  `deploy/`; `test/NN-*.test.ts`; `test/utils/`; `scripts/demo/`, `scripts/packaging/`,
  and the LocalNet helpers at `scripts/`.
- SDK: `src/runtime/`, `src/claim-tree/`, `src/campaigns/`, `src/transactions/`; unit specs
  colocated; `test/NN-*.test.ts`; `test/utils/` fixtures; one `src/index.ts` barrel.
  Production code reaches `src/generated/` only through `src/transactions/clients.ts`.
- CLI: `src/index.ts`; `src/options.ts` (shared `CliOptions` and command/network/signer
  types); `src/app/` (run, parse, usage, network); `src/commands/` (one command per file,
  `context.ts`, and `shared/`); `src/auth/` (open-session, mnemonic, wallet); specs
  colocated; `test/NN-*.test.ts`; `test/utils/` fixtures.
- Utils: flat entry points at the package root (`program-hash.ts`, `testing/`); tooling
  grouped by subsystem (`release/{packaging,publish,smoke}`, `work-tracking/`, `scripts/`).
- Frontend: `src/features/account/`, `src/features/layout/`, and
  `src/features/campaigns/{browse,create,detail,pledges,shared}/`; `src/components/`,
  `src/lib/` (with `lib/backend/`), `src/utils/`, `src/interfaces/`, `src/styles/`, and
  `src/test/`; one component per file; hooks named `use*.ts`.
- Backend: `src/app.ts` (Fastify composer), `db.ts`, `http.ts`, `index.ts`, `auth/`,
  `profiles/`, `uploads/`, and `test-fixtures.ts`; `migrations/` and `scripts/` at the
  package root; specs colocated.
- Constants: one `src/index.ts`; `dist/` is committed.

## Boundaries

- Frontend `lib`, `components`, and `utils` do not import `features`. A feature imports
  another feature only through `features/<domain>/index.ts`.
- SDK production code imports `src/generated` only through `transactions/clients.ts`.
- CLI direction is `app -> commands -> auth`; `src/options.ts` is the shared type module
  below all three.
- Backend `auth`, `profiles`, and `uploads` do not import the `app.ts` composer.
- Contract source does not import `deploy`, `scripts`, or `test`.
- Package imports use the entry point or a documented subpath; `@kasakame/*/src/*` and
  `@kasakame/*/dist/*` are blocked. `@kasakame/constants/source` and
  `@kasakame/utils/testing` are public subpaths.

## Naming

| Area | Files | Folders |
| --- | --- | --- |
| contracts | `contract.algo.ts`, `contract.algo.spec.ts`, kebab helpers | `smart_contracts/<name>/` snake_case; `deploy/`, `scripts/`, `test/` kebab |
| sdk, cli, backend, utils | kebab-case modules, `*.spec.ts`, `test-fixtures.ts` | kebab-case; `index.ts` at a seam |
| frontend | `PascalCase.tsx` (`main.tsx` entry), camelCase `.ts`, `use*.ts` hooks, `*.spec.ts(x)` | kebab-case |
| constants | one `index.ts` | n/a |

- Backend functions and variables are camelCase; backend file names follow the Node
  kebab-case rule.
- Unit specs: `*.spec.ts(x)`, colocated with the module.
- Integration: `test/NN-*.test.ts`; fixtures in `test/utils/` or a colocated
  `test-fixtures.ts`.
- Contracts: `contract.algo.spec.ts` only; a plain `.spec.ts` is not transformed by Puya.
- `*.d.ts` files are outside the filename rule; `use*` is the documented hook prefix.
- A moved file is renamed to its role in the new home; the old name does not survive.

## Split

Split when a file has two reasons to change, a folder becomes a junk drawer, a pipeline
stage appears, or the size budget trips (`complexity` 15, `max-lines` 300,
`max-lines-per-function` 200, `max-params` 5, `max-statements` 30, `max-depth` 4,
`max-nested-callbacks` 3). Tests and `**/scripts/**` tooling are outside the budgets;
`claim-tree.vectors.ts` keeps `max-lines` off as committed data.

- Split by operation (`create.ts`, `pledge.ts`, `refund.ts`) or pipeline stage
  (`packaging/`, `publish/`, `smoke/`), not by technical layer.
- One component per file; `shared/` holds helpers used by siblings in the same folder.
- Move the spec and fixtures with the module; split the spec when the module splits.
- Keep the public barrel thin; update it in the same change.

## Move checklist

1. Open an issue and branch with `kasakame-workflow`. A structural move is a
   `refactor(scope):` change of its own, not an opportunistic edit.
2. `git mv` the files; rename them to the new role; move specs and fixtures.
3. Update imports, barrels, tsconfig includes, ESLint globs and ignores, Vitest config, CI
   filters, and the module map (`docs/conventions.md#code-layout`, `docs/sdk.md`,
   `docs/cli.md`, `docs/frontend.md`, `AGENTS.md`).
4. Run `format`, `lint`, and `check-types`, then the affected test lane (see
   `kasakame-testing`). Contract changes also need `npm run build`, `test:size`, `test:measure`, and the
   `docs/limits.md` delta.
5. Keep behavior changes out of the move. If the move needs a behavior fix, land the fix
   before or after, with its own test.

## Do not

- Add a root `scripts/` folder or a root `package.json`.
- Add a `src/` wrapper for a single-entry package or a folder for symmetry.
- Copy a helper "temporarily" instead of moving it to its owner.
- Add an upward import: frontend `lib`/`components`/`utils` to `features`, CLI
  `commands`/`auth` to `app`, or backend concerns to `app.ts`.
- Add a direct generated-client import outside `sdk/src/transactions/clients.ts`; the
  target is one adapter.
- Import `projects/utils` into the packed runtime files of a published package.
- Leave a re-export seam forever; decide whether it is the adapter surface or migration
  scaffolding.
- Mix a move with a feature or a behavior change.

## Review

- New code is in its owning package; no duplicate helper; no upward import.
- Folder and file names match the naming table; specs and fixtures moved.
- Public surface updated and pinned; generated output untouched.
- The canonical map and area docs are updated; no stale path in `AGENTS.md`, CI, or the
  area doc.

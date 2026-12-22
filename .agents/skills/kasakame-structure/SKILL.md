---
name: kasakame-structure
description: Adding, moving, splitting, renaming, or deduplicating KasaKame source files, folders, packages, or entry points, or reviewing layout changes.
---

# KasaKame structure

Canonical folder maps and ESLint import zones live in [`docs/conventions.md#code-layout`](../../../docs/conventions.md#code-layout). Read it before moving files or adding folders.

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
| Shared LocalNet helpers and claim-tree reference | `projects/utils/testing/` |
| Frontend protocol adapters and singletons | `projects/frontend/src/lib/` (`lib/backend/` for optional backend) |
| Frontend shared UI | `projects/frontend/src/components/` |
| Frontend domain UI and hooks | `projects/frontend/src/features/<domain>/` |
| Backend concerns | `projects/backend/src/<concern>/` (composer in `app.ts`, shared schemas in `schemas.ts`, `db.ts`, `http.ts`) |

## Non-linted boundaries and naming

- **No root code or manifests:** repo root holds workspace config, `docs/`, and `.github/`; every runnable package lives under `projects/`. Keep `docs/` flat.
- **Published packages stay self-contained:** `projects/utils` is private and dev-only; packed runtime `files` of published packages must never import it.
- **Single generated-client adapter:** SDK production code imports `src/generated/` only through `src/chain/clients.ts` (and contract error data in `src/codes.ts` / `src/errors.ts`).
- **Package imports use entry points or documented subpaths:** `@kasakame/constants/source`, `@kasakame/utils/testing`, and `@kasakame/utils/localnet/network` are public subpaths; never import `@kasakame/*/src/*` or `@kasakame/*/dist/*`.
- **Constants single-file rule:** keep `projects/constants/src/index.ts` a single file of direct `export const` declarations so Puya can inline values; rebuild and commit `dist/`.
- **Contract specs require `.algo.spec.ts`:** plain `.spec.ts` files are skipped by the Puya transformer.
- **Frontend feature barrel:** cross-feature imports go through `features/<domain>/index.ts`; `lib`, `components`, and `utils` sit below `features`.
- **CLI direction:** `app -> commands -> auth`, with `src/options.ts` as the shared type module below all three.
- **Backend direction:** `auth`, `catalog` (including `catalog/watcher/`), `moderation`, `profiles`, and `uploads` sit below `app.ts`.
- **Naming:** kebab-case files and folders across packages (`PascalCase.tsx` for React components, `use*.ts` for hooks, snake_case for `smart_contracts/<name>/`). Rename moved files to their role in the new home.

## When to split

Split when a file owns two unrelated reasons to change, a folder becomes a catch-all, a pipeline stage emerges, or ESLint size/complexity budgets fail. Split by operation (`create.ts`, `pledge.ts`, `refund.ts`) or pipeline stage (`packaging/`, `publish/`, `smoke/`), never by technical layer. Move specs and fixtures with the module, and keep public barrels thin.

## Move checklist

1. **Isolate the move:** open a `refactor(<scope>):` issue and branch via `kasakame-workflow`, keeping structural moves separate from behavior changes.
   - *Done when:* the branch holds only the move and its wiring updates.
2. **Move and rename together:** `git mv` source, colocated `*.spec.ts(x)`, and fixtures, renaming to the new role.
   - *Done when:* no duplicate helper or dead re-export seam remains.
3. **Update every reference:** imports, barrels, `tsconfig`, ESLint globs/ignores, Vitest configs, `.github/workflows/build-and-test.yml` `paths-filter`, `docs/conventions.md#code-layout`, and area docs.
   - *Done when:* grep finds zero stale paths across code, config, CI, and docs.
4. **Verify:** run `format`, `lint`, `check-types`, the affected test lanes (`kasakame-testing`), and repo Markdown/doc checks.
   - *Done when:* every check passes green.

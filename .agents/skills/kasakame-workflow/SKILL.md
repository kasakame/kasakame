---
name: kasakame-workflow
description: KasaKame issues (project #1, create-issue.ts, GraphQL read), branches, PRs, local gate, and CI lanes. Load with git-workflow.
---

# KasaKame workflow

Use `git-workflow` for generic git/PR steps. This skill holds KasaKame project IDs, scopes, local gate checks, and CI lane names.

- **Creating or reading issues** (templates, `create-issue.ts` flags, GraphQL query): read [`issues.md`](issues.md).
- **Full work-tracking rules and automation:** [`docs/work-tracking.md`](../../../docs/work-tracking.md).

## Working loop

1. Read the issue acceptance criteria, `.github/pull_request_template.md`, and the owning docs from `AGENTS.md` (plus any touched package `README.md`).
2. Before the first edit, write a short plan table: `Criterion | Files (reused helper?) | Tests & lane | Owning docs, README & configs`.
3. Branch (`gh issue develop`), implement, and keep the plan current as the diff changes.
4. Run `code-review` against `main` before proposing the commit, and fix what it finds.
5. Run the local gate, then propose the commit and open the PR with the template filled from the plan.

## Repository facts

- **Remote / branch / gate:** `kasakame/kasakame`, default branch `main`, required check `Gate` (from `build-and-test`), squash merge only.
- **Project:** `KasaKame` (number `1`, owner `kasakame`).
- **Commit types:** `feat`, `fix`, `refactor`, `perf`, `build`, `chore`, `ci`, `docs`, `test`, `style`, `revert`.
- **Commit scopes:** `contracts`, `constants`, `sdk`, `frontend`, `cli`, `backend`, `utils`, `ci`, `infra`, `docs`, `maintenance`. Omit scope when a change spans multiple areas.

## Issue hierarchy

`Component → Epic → Ticket (Task | Bug | Feature)`. Every ticket sits under an epic; every epic sits under a component. Choose the owning Component by the repo area the PR edits, then pick or create a focused epic under it (see [`issues.md`](issues.md)).

| Component | Issue | Component | Issue |
| --- | --- | --- | --- |
| contracts | #37 | backend | #41 |
| frontend | #38 | ci | #42 |
| sdk | #39 | infra | #43 |
| cli | #40 | maintenance | #45 |

Update project status to `In Progress` when work starts and `Done` after merge:

```bash
gh project item-edit 1 --owner kasakame \
  --url https://github.com/kasakame/kasakame/issues/<N> \
  --field Status --value "In Progress"
```

## Branch and pull request

- Create a linked branch from fresh `main`:

```bash
gh issue develop <N> --repo kasakame/kasakame --base main --name <type>/<N>-<slug> --checkout
```

- **PR title:** `<type>(<scope>): <summary>` (or `<type>: <summary>` across areas), at most 72 characters.
- **PR body:** fill `.github/pull_request_template.md` (`Summary`, `Changes`, `Testing`, `Checklist`, `Related issue`). Link `#N` (add `Closes #N` only if the branch was not linked via `gh issue develop`). Write file links as full GitHub URLs with the path as anchor text.
- One issue per PR; wait for explicit approval before committing, pushing, or merging.
- **Slicing, sizing, and release-first:** default to one concern per issue and PR (~50–400 added lines of hand-written code and tests, excluding lockfiles, generated files, and pure moves); propose the split upfront for larger features or review follow-ups. Structural moves, process/docs changes, and behavior changes stay on separate branches. Downstream feature PRs consume published upstream packages; upstream breaking changes include only minimal direct-dependent compatibility updates ([`docs/work-tracking.md#slicing-and-sizing`](../../../docs/work-tracking.md#slicing-and-sizing)).

## Local gate

Run in order on every touched package before opening or updating a PR:

1. `npm run format` → `npm run lint` → `npm run check-types` → `npm run test:coverage`
2. Package-specific checks (matching `build-and-test.yml`):
   - **Contracts:** `npm run build`, `npm run test:size`, `npm run test:measure`, `npm run test:integration`, `npm run test:pack`
   - **Constants:** `npm run build` (commit `dist/`), `npm run test:pack`
   - **SDK:** `npm run spec:check`, `npm run test:pack`, and `npm run test:integration` for chain changes
   - **CLI:** `npm run build`, `npm run test:pack`, and `npm run test:integration` for chain changes
   - **Frontend:** `npm run build:localnet` (or `build:testnet`)
   - **Backend:** `npm run build`, `npm run db:migrate`, `npm run db:check`, `npm run test:coverage`, `npm run spec:check` (regenerate `openapi.yaml` with `npm run spec:report`), `npm run test:integration`
3. Repo-wide checks:
   - Comments (every change): `node projects/utils/scripts/check-comments.ts`
   - Markdown/docs (any `.md` change): `npx --yes markdownlint-cli2@0.23.2` and `npm run lint:docs --prefix projects/utils`
   - Shell scripts (any `.sh` change): `shellcheck -x <path>` on each modified `.github/scripts/*.sh` file

Done when every applicable command passes green.

## CI lanes

- **`build-and-test`** — PR workflow; `Gate` aggregates all triggered jobs. Watch with `gh pr checks <N> --repo kasakame/kasakame --watch --interval 20`.
- **`work-tracking`** — validates issue fields and reconciles epic status from children.
- **`heavy-tests`** — scheduled/manual cap-scale contract runs (~5 h each); never blocks PRs.
- **Releases** — manual `release-{contracts,constants,sdk,cli}.yml`; use `kasakame-release`.

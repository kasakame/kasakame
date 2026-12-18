# Work tracking

KasaKame tracks work in the [KasaKame project](https://github.com/orgs/kasakame/projects/1) (`kasakame` org, public, linked to `kasakame/kasakame`). The project README is the canonical reference for hierarchy, field definitions, views, and read recipes:

```bash
gh project view 1 --owner kasakame --format json --jq .readme
```

## Creating an issue

Create an issue for any change that needs a pull request. Edit project views, fields, and descriptions directly in the project UI.

### Components and parent epics

`Component` is a single-select field derived from the parent epic (`Component → Epic → Ticket`). Pick the owning `Component` by the area of the repository the PR edits, then select an existing epic under that Component or create a focused epic under it:

- **Product packages:** `contracts` (`projects/contracts` and protocol `projects/constants`), `sdk` (`projects/sdk`), `cli` (`projects/cli`), `frontend` (`projects/frontend`), `backend` (`projects/backend`).
- **CI and ops:** `ci` (GitHub Actions workflows, CI scripts, release automation tooling), `infra` (hosting, domain, and live network deployments).
- **Maintenance:** `maintenance` (`projects/utils`, linting, guides under #64, consumer dependency bumps under #65, and package release PRs under #953).

### Acceptance criteria

The issue owns the behavior: one observable outcome per line, without file or test names. The PR owns the proof: its changes bullets name the files that satisfy each criterion and end with the docs updated. Decisions live on the issue; the PR links to them.

### Script

Run from the repository root (Node 24 type stripping; pass `--help` on any script under `projects/utils/work-tracking/`):

```bash
node projects/utils/work-tracking/create-issue.ts \
  --type Task \
  --parent 52 \
  --priority P2 \
  --effort Medium \
  --title "Add the thing" \
  --body-file /tmp/body.md
```

For an epic, pass `--type Epic` and the component issue number as `--parent`. The script validates the parent number and type, derives `Component`, sets `Priority` and `Effort`, adds the issue to Project #1, and verifies the result.

### Body links

Write issue and PR references as bare `#123`, and file references as full GitHub URLs with the path as link text (`[docs/sdk.md](https://github.com/kasakame/kasakame/blob/main/docs/sdk.md)`). `body-links.ts` rejects backticked issue numbers and bare-path bullets under `## Links`.

### Web UI

Use the Task, Bug, Feature, or Epic form, then set the parent under **Sub-issue** (epic under component, ticket under epic) and fill `Component`, `Priority`, and `Effort` in the sidebar.

## Automation

`.github/workflows/work-tracking.yml` runs on issue open, reopen, close, retype, and field changes (concurrency keeps the latest run per issue):

- **`check-issue`** (`projects/utils/work-tracking/check-issue.ts`, `GITHUB_TOKEN`): derives `Component` from the parent chain and syncs the `needs-triage` label when type, parent, `Component`, `Priority`, or `Effort` is missing. Skips closed issues and `Component` issues.
- **`epic-automation`** (`projects/utils/work-tracking/epic-automation.ts`, `PROJECT_TOKEN` + `GITHUB_TOKEN`): sets the parent epic `Status` to `In Progress` or `Done` from its children and reopens a closed epic that still has open children.

**Required secret:** `PROJECT_TOKEN` — a fine-grained PAT on owner `kasakame` with repository `kasakame/kasakame` (`Issues: read`) and organization `Projects: read and write` (`GITHUB_TOKEN` handles issue reopen only).

**Built-in project workflows:** keep both `Auto-close issue` (closes an issue when `Status` becomes `Done`) and `Item closed` (sets `Status` to `Done` when closed) enabled so epic status and open/closed state stay in sync.

Manual run for one issue:

```bash
gh workflow run work-tracking.yml -f issue_number=<number>
```

## Configuration and scripts

`projects/utils/work-tracking/` holds `config.json` (project, field, option, and component IDs), `config.ts`, `gh.ts`, `body-links.ts`, `component-tree.ts`, `inputs.ts`, `sub-issues.ts`, and the four CLI scripts (`create-issue.ts`, `check-issue.ts`, `show-work-tracking.ts`, `epic-automation.ts`). After changing project fields, options, or components, validate against the live project and update `lastVerified`:

```bash
node projects/utils/work-tracking/show-work-tracking.ts
```

## Pull requests and verification

Link one issue per PR using `gh issue develop <N> --name type/N-slug --checkout` (or add `Closes #N` in the PR body if unlinked). Verify an existing issue's metadata with:

```bash
gh issue view <number> --repo kasakame/kasakame --json issueType,parent,projectItems
```

### Slicing and sizing

- **One concern per issue and PR:** group work by shared behavior, subsystem, or invariant rather than by package or audit pass alone. Structural moves, docs/process updates, and behavior changes stay on separate branches.
- **Reviewable size:** aim for roughly 50–400 added lines of hand-written code and tests per PR (excluding lockfiles, generated artifacts, and pure file moves). For larger features or review follow-ups, propose the issue split upfront before creating tickets. A few genuinely tiny, low-risk, same-package fixes may share one ticket only when the combined PR stays small and easy to review.
- **Release-first and source compatibility:** follow the package order in [`architecture.md#package-dependency-graph`](architecture.md#package-dependency-graph). Prefer additive upstream changes; when a breaking upstream change requires direct-dependent source updates so the affected local chain stays buildable and tested, include only the minimal compatibility updates in that PR and leave downstream feature work for a follow-up PR after the upstream release and consumer bump. Use small focused or stacked issues and PRs for compatibility and release sequencing.

## Maintenance

- Promote a ticket to an epic when it splits into independent deliverables, moving remaining work into child tickets.
- Re-parent tickets when their owning epic changes and align `Component`.
- Update this page and the project README together when workflow rules change.

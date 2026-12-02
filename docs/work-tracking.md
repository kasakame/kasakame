# Work tracking

KasaKame tracks work in the [KasaKame project](https://github.com/orgs/kasakame/projects/1). The project is owned by the `kasakame` organization, is public, and is linked to the `kasakame/kasakame` repository. Issues hold the work; the project holds the views and the workflow status.

The project README is the source of truth for the hierarchy, field definitions, views, and read recipes. Read it with:

```bash
gh project view 1 --owner kasakame --format json --jq .readme
```

The read recipes cover components, epics, field filters, missing metadata, text search, and combined GraphQL reads. This page covers the creation workflow, automation, verification, and maintenance.

## Creating an issue

Create an issue only for a change that needs a pull request. Project metadata edits, such as views, fields, and descriptions, happen directly in the project.

### Script

Use the script from the repository root for every new ticket and epic:

```bash
node projects/utils/work-tracking/create-issue.ts \
  --type Task \
  --parent 52 \
  --priority P2 \
  --effort Medium \
  --title "Add the thing" \
  --body-file /tmp/body.md
```

For an epic, pass the component as the parent:

```bash
node projects/utils/work-tracking/create-issue.ts \
  --type Epic \
  --parent 39 \
  --priority P2 \
  --effort High \
  --title "New workstream" \
  --body-file /tmp/epic.md
```

The script validates the parent type, derives `Component`, sets `Priority` and `Effort`, adds the issue to the project, and verifies the result. It prints the issue URL and a summary line.

### Body links

Write references in the body as links: bare #123 for an issue or PR, and a full
GitHub URL for a file with the path as the text. Backticks make a reference
inert.

```markdown
## Links

- #123 - the decision this follows
- [docs/sdk.md](https://github.com/kasakame/kasakame/blob/main/docs/sdk.md)
```

`create-issue.ts` rejects a backticked issue reference and a Links bullet that
is only a path; the error shows the correct format.

### Web UI

Use the Task, Bug, Feature, or Epic form. The form sets the issue type. After creating the issue, set the parent from the **Sub-issue** menu: an epic goes under a component, and a ticket goes under an epic. Then set `Component`, `Priority`, and `Effort` in the sidebar.

The `check-issue` job fills a missing or mismatched `Component` from the parent and adds `needs-triage` when the type, parent, `Component`, `Priority`, or `Effort` is missing. The **Needs triage** view lists those issues.

## Automation

The `work-tracking` workflow runs when an issue is opened, reopened, closed, retyped, or has a field changed. It has two jobs. `check-issue` runs `projects/utils/work-tracking/check-issue.ts`, which fills `Component` from the parent chain and keeps the `needs-triage` label in sync. It skips closed issues and `Component` issues. `epic-automation` runs `projects/utils/work-tracking/epic-automation.ts`, which sets the parent epic to `In Progress` or `Done` and reopens a completed epic when it still has open children.

The project's built-in workflows finish the loop: `Auto-close issue` closes an issue when its `Status` becomes `Done`, and `Item closed` sets `Status` to `Done` when an issue is closed. Keep both enabled.

A field update emits one event per field; the concurrency group keeps the latest run for the issue.

The epic job needs a repository secret `PROJECT_TOKEN`: a fine-grained PAT with Organization Projects read and write plus Issues read. `GITHUB_TOKEN` cannot access Projects. The built-in `Auto-close issue` workflow closes the epic when the script sets `Done`; if it is disabled, the epic stays open at `Done`.

Run the workflow manually for one issue with:

```bash
gh workflow run work-tracking.yml -f issue_number=<number>
```

## Configuration

Stable project and field IDs and the component issue numbers live in `projects/utils/work-tracking/config.json`. The scripts read it. Validate the configuration against the live project and print the component-to-epic tree with:

```bash
node projects/utils/work-tracking/show-work-tracking.ts
```

## Pull requests

Every PR links one issue. Create the branch with `gh issue develop <N> --name type/N-slug --checkout`; the linked branch closes the issue on merge. If the branch is not linked, add a `Closes` line with the issue number to the PR body. The issue fields are set when the issue is created; the PR template covers the PR work.

## Verification

The creation script verifies each new issue. For an existing issue, check the parent and type with the CLI and check the fields in the issue sidebar:

```bash
gh issue view <number> --repo kasakame/kasakame --json issueType,parent,projectItems
```

The issue must have a type, a parent of the right type, a matching `Component`, a `Priority`, and an `Effort`.

## Maintenance

Keep the hierarchy and the fields aligned:

- Create an epic when a ticket grows into several independent deliverables, then move the remaining scope into child tickets.
- Re-parent tickets when their owning epic changes, and update `Component` to match the new parent.
- Let the built-in `Auto-close issue` workflow close an epic when all its children are done and no follow-up epic exists; close it manually if the workflow is disabled.
- Keep the linked issue's fields current before opening a pull request.
- Update this page and the project README together when the workflow changes.

---
name: kasakame-workflow
description: "Use only in the kasakame/kasakame repository. Carries project #1 IDs, the Component/Epic/Ticket hierarchy, the issue creation script, the issue-read query, branch and commit scopes, the PR template, the local gate, and CI lanes. Load together with git-workflow for any issue, branch, PR, or CI work."
---

# KasaKame workflow

Use `git-workflow` for the generic steps. This skill adds the KasaKame project facts and commands.

## Repository

- Remote: `kasakame/kasakame`; default branch `main`; required check `Gate`.
- Project: `KasaKame`, number 1, owner `kasakame`.
- Work-tracking guide: `docs/work-tracking.md`. Read the project README with `gh project view 1 --owner kasakame --format json --jq .readme`.
- Branch and commit types: `feat`, `fix`, `refactor`, `perf`, `build`, `chore`, `ci`, `docs`, `test`, `style`, `revert`.
- Commit scopes: `contracts`, `frontend`, `sdk`, `cli`, `backend`, `ci`, `infra`, `docs`, `maintenance`. Omit the scope when a change spans several.

## Hierarchy

Component → Epic → Ticket (`Task`, `Bug`, `Feature`).

| Component | Issue |
| --- | --- |
| contracts | #37 |
| frontend | #38 |
| sdk | #39 |
| cli | #40 |
| backend | #41 |
| ci | #42 |
| infra | #43 |
| docs | #44 |
| maintenance | #45 |

- An epic's parent is its component.
- A ticket's parent is an epic. A ticket never sits under another ticket.
- Every issue has a type, a parent, `Component`, `Priority`, and `Effort`.

## Create an issue

Never use raw `gh issue create`. The script sets the type, parent, fields, and project membership, then verifies the result:

```bash
node projects/utils/work-tracking/create-issue.ts \
  --type Task \
  --parent <epic-number> \
  --priority P2 \
  --effort Medium \
  --title "..." \
  --body-file /tmp/body.md
```

- Epic: `--type Epic --parent <component-number>`.
- Ticket: `--type Task|Bug|Feature --parent <epic-number>`.
- Component: `--type Component --title "..." --body-file ...`; no parent, priority, or effort.
- `Priority`: `P1` blocks the release, funds, or security; `P2` is current-milestone work; `P3` is later work.
- `Effort`: `High` is multi-day, cross-package, or contract/security work; `Medium` is a focused PR or about a day; `Low` is a small fix, docs, config, or dependency bump.

Task body:

```markdown
## Context

Current behavior:
Why it matters:
Relevant decisions or links:

## Acceptance criteria

- [ ] ...

## Links

- #123 - related decision
- [docs/sdk.md](https://github.com/kasakame/kasakame/blob/main/docs/sdk.md)
```

References in the body are links: write an issue or PR as bare #123 and a file
as a full GitHub URL with the path as the text. Backticks make a reference
inert.

Epic body:

```markdown
## Description

Outcome:
Why it matters:
In scope:

## Definition of done

- [ ] ...
```

## Read a ticket with its comments

This query returns the type, parent epic, component, native fields, project `Status`, labels, milestone, linked PRs, and comments in one call. `issue.graphql` sits next to this skill.

```bash
gh api graphql \
  -F query=@.agents/skills/kasakame-workflow/issue.graphql \
  -F number=<N> \
  --jq '.data.repository.issue | {number,title,state,url,type:.issueType.name,parent:.parent.number,epic:.parent.title,component:.parent.parent.title,labels:[.labels.nodes[].name],milestone:.milestone.title,fields:(.issueFieldValues.nodes|map({(.field.name):.name})|add),status:([.projectItems.nodes[0].fieldValues.nodes[]|select(.field.name=="Status")|.name]|.[0]),subIssues:.subIssuesSummary,prs:[.closedByPullRequestsReferences.nodes[]|{number,state}],comments:[.comments.nodes[]|{author:.author.login,createdAt,body}]}'
```

Read the comments and linked PRs before starting or updating work. Fallback without the native fields:

```bash
gh issue view <N> --repo kasakame/kasakame --comments --json number,title,state,issueType,parent,labels,milestone,assignees,projectItems,subIssuesSummary,closedByPullRequestsReferences,comments
```

## Status

```bash
gh project item-edit 1 --owner kasakame \
  --url https://github.com/kasakame/kasakame/issues/<N> \
  --field Status --value "In Progress"
```

Move to `In Progress` when work starts and `Done` after the PR merges and acceptance criteria pass. The `work-tracking` workflow reconciles epic status from its children.

## Branch

```bash
git fetch origin
git switch main
git pull --ff-only
gh issue develop <N> --repo kasakame/kasakame --base main --name <type>/<N>-<slug> --checkout
```

Use the commit type as the prefix, the issue number next, then a short slug, for example `feat/42-backer-banner`. Never push to `main`.

## Pull request

- Title: `<type>(<scope>): <summary>`, at most 72 characters.
- Body: fill `.github/pull_request_template.md` with Summary, Changes, Testing, Checklist, and Related issue.
- Link the issue as `#N`. Add `Closes #N` only when the branch is not linked through `gh issue develop`.
- One issue per PR; squash merge; wait for explicit approval before merging.

```bash
gh pr create --base main --title "<type>(<scope>): <summary>" --body-file /tmp/pr.md
gh pr view <N> --repo kasakame/kasakame --comments --json number,title,state,mergeable,mergeStateStatus,reviewDecision,closingIssuesReferences,statusCheckRollup,url
```

## Local gate

Run these in order: format, lint, type-check, tests. A failed check does not stop the rest, but all must pass.

```bash
cd projects/<project>
npm run format
npm run lint
npm run check-types
npm run test:coverage
```

- Contracts: `npm run build` when the program changed, `npm run test:size`, `npm run test:measure`, and `npm run test:integration` after `algokit localnet start`.
- Repo docs: `npx --yes markdownlint-cli2@0.23.2`.
- Shell scripts: run ShellCheck per file; `xargs` is blocked by the global permissions.
- Comments: `node projects/utils/scripts/check-comments.ts`.
- Never run `test:cap:*` locally; the `heavy-tests` workflow owns them.
- Contract changes also require the size/page/MBR/fee and opcode report in `docs/limits.md`. A campaign program change requires the Registry hash update and a new Registry + Vault deploy. Before MainNet, that redeploy and constant changes are allowed and expected; decide from the measured user cost and headroom, not from the hash change alone.

## CI

```bash
gh pr checks <N> --repo kasakame/kasakame --watch --interval 20
gh run list --branch <branch> --limit 10 --json databaseId,workflowName,status,conclusion,url
gh run view <run-id> --json jobs --jq '.jobs[] | select(.conclusion=="failure") | {name, databaseId}'
gh run view <run-id> --log-failed
gh run view <run-id> --log --job <job-id>
```

`build-and-test` is the PR workflow; `Gate` is the required check. `work-tracking` keeps issue fields and epic status aligned. `heavy-tests` is scheduled or manual and never blocks a PR.

## Docs map

Read only the doc for the area you touch:

| Area | Docs |
| --- | --- |
| Contracts, limits, protocol | `docs/limits.md`, `docs/campaign.md`, `docs/claim-tree-protocol.md` |
| SDK | `docs/sdk.md` |
| Frontend | `docs/frontend.md` |
| CLI | `docs/cli.md` |
| Testing | `docs/testing.md` |
| CI | `docs/ci.md` |
| Work tracking | `docs/work-tracking.md` |
| Conventions | `docs/conventions.md` |

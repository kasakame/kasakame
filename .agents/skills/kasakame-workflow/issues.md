# KasaKame issue creation and reading

Disclosed reference for [`kasakame-workflow`](SKILL.md).

## Create an issue

Before creating tickets for a large feature, audit, or review follow-up, slice the work by concern into focused issues ([`docs/work-tracking.md#slicing-and-sizing`](../../../docs/work-tracking.md#slicing-and-sizing)) and propose the breakdown upfront. Always use `create-issue.ts` (never raw `gh issue create`). It sets the type, parent, native fields, and Project #1 membership, then verifies the result:

```bash
node projects/utils/work-tracking/create-issue.ts \
  --type Task \
  --parent <epic-number> \
  --priority P2 \
  --effort Medium \
  --title "..." \
  --body-file /tmp/body.md
```

- **Epic:** `--type Epic --parent <component-number>`
- **Ticket:** `--type Task|Bug|Feature --parent <epic-number>` — pick the Component for the repo area the PR edits first, then select an epic under that Component (or create a focused epic under it). Package releases use #953, consumer dependency bumps use #65, and guides use #64 (all under `maintenance` #45).
- **Component:** `--type Component --title "..." --body-file ...` (no parent, priority, or effort)
- **Priority:** `P1` blocks release, funds, or security; `P2` is current-milestone work; `P3` is later work.
- **Effort:** `High` is multi-day, cross-package, or contract/security work; `Medium` is a focused PR (~1 day); `Low` is a small fix, docs, config, or dependency bump.

Write references as clickable links: bare `#123` for issues/PRs and full GitHub URLs with the path as link text (`[docs/sdk.md](https://github.com/kasakame/kasakame/blob/main/docs/sdk.md)`). Keep each paragraph and bullet on a single line.

### Task / Bug / Feature body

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

Acceptance criteria describe observable behavior, not implementation. The PR changes bullets name the file, test, or doc that proves each bullet and list the docs updated; keep those names out of the issue.

### Epic body

```markdown
## Description

Outcome:
Why it matters:
Scope:

## Definition of done

- [ ] ...
```

## Read a ticket with comments

Single GraphQL query returning type, parent epic, component, native fields, project `Status`, labels, milestone, linked PRs, and comments (`issue.graphql` sits next to this file):

```bash
gh api graphql \
  -F query=@.agents/skills/kasakame-workflow/issue.graphql \
  -F number=<N> \
  --jq '.data.repository.issue | {number,title,state,url,type:.issueType.name,parent:.parent.number,epic:.parent.title,component:.parent.parent.title,labels:[.labels.nodes[].name],milestone:.milestone.title,fields:(.issueFieldValues.nodes|map({(.field.name):.name})|add),status:([.projectItems.nodes[0].fieldValues.nodes[]|select(.field.name=="Status")|.name]|.[0]),subIssues:.subIssuesSummary,prs:[.closedByPullRequestsReferences.nodes[]|{number,state}],comments:[.comments.nodes[]|{author:.author.login,createdAt,body}]}'
```

Fallback without native fields:

```bash
gh issue view <N> --repo kasakame/kasakame --comments --json number,title,state,issueType,parent,labels,milestone,assignees,projectItems,subIssuesSummary,closedByPullRequestsReferences,comments
```

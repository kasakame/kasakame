## Summary

<!-- What shipped, and why? One or two sentences; link the issue instead of repeating its context. -->

## Acceptance mapping

<!-- One row per issue acceptance bullet: the file and test (or doc) that proves it. -->

| Issue criterion | Proof |
| --------------- | ----- |
| ...             | ...   |

## Changes

<!-- Bullet list of the key changes. -->

## Docs

<!-- Owning docs updated, or "none - no behavior, command, limit, layout, or process change." -->

## Testing

<!-- How was this tested? e.g. contract simulator tests, `npm run build`, manual LocalNet steps. -->

## Checklist

- [ ] Each acceptance criterion is mapped above to the code and test that proves it (docs for a docs bullet)
- [ ] Tests added or updated, and passing
- [ ] Docs updated if behavior, commands, or limits changed
- [ ] Layout: new code is in its owning package, no duplicate helper, specs and fixtures moved, module map updated
- [ ] Diff read cold; configs and coverage includes match the change
- [ ] No secrets or generated artifacts committed

## Related issue

<!-- Link the issue, e.g. #123. Use a gh issue develop branch or write Closes #123; both close the issue on merge. -->

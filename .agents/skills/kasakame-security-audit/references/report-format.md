# Audit Report Format

Use this reference for a KasaKame full audit or any review that produces findings.

## Coverage table

Every audit starts with a table that covers the full scope. No row is omitted.

| # | Area | Check | Verdict | Evidence |
| --- | --- | --- | --- | --- |
| 1 | Algorand | Rekeying | clear | `campaign/contract.algo.ts:...` rejects `rekeyTo` |
| 2 | Algorand | `CloseRemainderTo` | found | `CON-...` missing for path X |
| 3 | Algorand | `AssetCloseTo` | n/a | ALGO-only protocol; no ASA transfer path |

Verdicts:

- `found` — cite `file:line` and write the finding below.
- `clear` — the check applies and the code handles it; name the guard or test.
- `n/a` — the check cannot apply; give the reason. Not looking is not `n/a`.

A table with an empty verdict, or with fewer rows than the agreed scope, is an incomplete audit. Say so in the report.

## Finding template

```markdown
## [SEVERITY] Short title

**Status:** confirmed | needs-validation
**Location:** `path/file.algo.ts:123`
**Boundary:** lower-trust actor -> protected resource
**Preconditions:** what the actor needs or controls
**Impact:** concrete loss, lock, bypass, or state change
**Evidence:** code trace, command, test ID, and observed result
**Fix:** smallest source change that enforces the invariant
**Regression test:** the test that fails before the fix and passes after
```

For `needs-validation`, replace severity with `needs-validation`, state the missing fact, and give a safe way to establish it. Do not assign severity to an unconfirmed hypothesis.

## Severity anchors

- **Critical** — direct loss or permanent lock of user funds; forged proof payout; vault authorization bypass; rekey or close drain.
- **High** — double refund; cross-campaign replay; state-machine bypass with fund impact; Registry admission bypass; fee griefing that locks funds.
- **Medium** — limited-impact authorization or denial of service; frontend signs the wrong network or group; backend session weakness; box MBR griefing.
- **Low** — hardening with limited practical effect.
- **Informational** — non-exploitable observation, documentation drift, or defense-in-depth note.

If the concrete damage cannot be stated, the severity is lower than it feels. A missing best practice is not a finding by itself.

## Evidence rules

- Cite `file:line` for every code claim.
- Give the exact command and result for every dynamic claim.
- Reproduce on LocalNet with throwaway accounts.
- Prefer an existing test ID when it proves the point; read the test before trusting it.
- Redact secrets, mnemonics, API keys, and session tokens.
- Do not modify target source to make a finding easier to demonstrate.

## Report structure

1. **Scope** — repositories, paths, commit, and worktree state.
2. **Method** — modes, tools, test lanes, and coverage limits.
3. **Coverage** — the full table.
4. **Confirmed findings** — ordered by severity.
5. **Needs validation** — hypotheses with the missing fact.
6. **Rejected candidates** — what was checked and why it is not a finding, when useful.
7. **Residual risks and out of scope** — what this pass did not establish.
8. **Appendix** — commands, test IDs, and environment details.

## Illustrative finding

This is a format example, not a finding in this repository:

```markdown
## [CRITICAL] Pledge accepts a closing payment

**Status:** confirmed
**Location:** `projects/contracts/smart_contracts/campaign/contract.algo.ts:...`
**Boundary:** backer -> vault balance
**Preconditions:** backer submits the pledge group with `closeRemainderTo` set
**Impact:** the vault payment could close the backer account and redirect the remainder
**Evidence:** `CON-...` does not cover `closeRemainderTo`; LocalNet reproduction shows the group accepted
**Fix:** reject a non-zero `closeRemainderTo` on the pledge payment before the leaf append
**Regression test:** add the closing-payment case to `CON-122` and assert state and balances unchanged
```

Replace the location, test, and reproduction with the real ones before using it in a report.

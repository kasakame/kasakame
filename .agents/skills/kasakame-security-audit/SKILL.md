---
name: kasakame-security-audit
disable-model-invocation: true
description: Security review and full audit across KasaKame contracts, claim tree, SDK, CLI, frontend, backend, and deployment.
---

# KasaKame security audit

Read `AGENTS.md` and the area docs for the surface under review (`docs/architecture.md`, `docs/campaign.md`, `docs/claim-tree-protocol.md`, `docs/limits.md`, `docs/sdk.md`, `docs/frontend.md`, `docs/cli.md`, `docs/backend.md`, or `docs/ci.md`). Read all of them only for a full audit. Use CodeGraph when `.codegraph/` exists.

## Load the generic scanner first

Load `algorand-vulnerability-scanner` before hunting. It supplies the 11 Algorand patterns, coverage table, Tealer usage, and detection guidance; this skill supplies KasaKame scope, invariants, known design decisions, evidence, and reporting. Translate PyTeal/TEAL examples to Algorand TypeScript/Puya and inspect compiled TEAL. If the generic scanner is unavailable, state that the audit is partial.

## Modes

- **Focused review (default):** answer a specific security question, review a diff, or inspect one subsystem. Run only the checks for the affected surface.
- **Full audit:** run the full coverage plan and evidence pass when explicitly requested. Ask before writing report files.

An audit describes findings and fixes without modifying target source.

## Phase workflow

1. **Reconnaissance:** read the relevant docs, map in-scope surfaces and trust boundaries, and state coverage limits.
2. **Coverage plan:** combine the 11 Algorand patterns with the KasaKame checks below. Every in-scope row starts `planned`.
3. **Evidence:** trace code paths, run the relevant test lane, and build a LocalNet reproduction where needed. Cite `file:line` and command output.
4. **Candidate validation:** require a concrete actor, precondition, crossed boundary, and fund or state impact. Classify `confirmed`, `needs-validation`, or `rejected`.
5. **Independent verification:** re-read source and tests for every confirmed finding and reproduce its effect; reject anything that fails verification.
6. **Report:** fill every coverage row (`found`, `clear`, `n/a`), then separate confirmed findings from `needs-validation` gaps.

## Scope

| Surface | Primary files | Trust boundary |
| --- | --- | --- |
| Campaign | `projects/contracts/smart_contracts/campaign/contract.algo.ts` | Backer/creator wallets to locked funds and campaign state |
| ClaimsVault | `projects/contracts/smart_contracts/claimsvault/contract.algo.ts` | Campaign apps and backers to pooled funds and per-campaign boxes |
| Registry | `projects/contracts/smart_contracts/registry/contract.algo.ts` | Any deployer to the admitted campaign program hash |
| Claim tree | `projects/sdk/src/claim-tree/`, `projects/utils/testing/claim-tree/reference.ts`, `docs/claim-tree-protocol.md` | Backer identity, amount, payment ID, and proof path |
| SDK send and chain path | `projects/sdk/src/transactions/`, `projects/sdk/src/chain/` | User intent to signed atomic groups and chain reads |
| CLI | `projects/cli/src/` | Signers, mnemonics, WalletConnect sessions, and assembled groups |
| Frontend | `projects/frontend/src/` | Wallet, network, and transaction display |
| Backend | `projects/backend/src/` | Wallet-signature auth, sessions, uploads, and user data |
| Deployment | `projects/contracts/deploy/`, env templates, release workflows | Registry/Vault hashes, sweep target, refund window, OIDC publish |

## Core invariants and threat model

- Vault balance covers all live pledges (`paidIn - paidOut` per campaign); residual sweep runs only after the 730-day failed-campaign refund window.
- Every refund leaf binds backer address, amount, payment TxID, and a domain separator; proofs cannot replay across campaigns (each verifies against that campaign's box root), positions, or amounts.
- Each pledge payment backs exactly one `Campaign.pledge` and one top-level `Vault.credit`; group adjacency, sender, receiver, amount, close/rekey, and fees are verified.
- Campaign state transitions Open → Failed or Claimed once; authorization is explicit (creator-only claim/delete/unregister, campaign-only inner vault payouts, ownerless Registry admission by program hash, one-time permissionless `bindVault`).
- Frontend and backend hold no user keys; users sign the group displayed on the intended network.

Full equations, authorization matrix, and adversarial scenarios: [`references/kasakame-threat-model.md`](references/kasakame-threat-model.md).

## KasaKame-specific checks

| # | Check | What clear looks like |
| --- | --- | --- |
| 1 | Vault conservation | `paidIn`/`paidOut`, vault balance, and campaign box agree across every lifecycle and delete path. |
| 2 | Leaf binding | Domain separation, field order, amount endianness, and TxID match the protocol. |
| 3 | Proof replay | Nullified leaves, cross-campaign replay, stale frontiers, forged paths, position swaps, and amount tampering reject with state untouched. |
| 4 | Registry admission | Campaign hash, vault hash, sweep target, and refund window are fixed at create; only the matching vault binds; impostor campaigns reject. |
| 5 | State machine | Open/Failed/Claimed is single-transition; final-day goal protection, `settleOpen`, deadline, and refund window behave as documented. |
| 6 | Settlement and cleanup | `delete`, `notifyDelete`, `releaseClaimed`, and `finalize` release box MBR once, preserve refunds, and reject early calls. |
| 7 | Fee and box handling | `pledgeExtraFee`/`spendExtraFee` cover OpUp takes; required boxes and Registry references are declared; one payment backs one credit. |
| 8 | Wallet and CLI flow | Frontend and CLI sign on the intended network, match displayed intent, and avoid leaking key material. |
| 9 | Backend auth and uploads | Wallet-signature sessions, secrets, validation, parameterized SQL, CORS/CSRF, rate limits, and upload caps hold. |
| 10 | Deployment | Registry/Vault app IDs, program hashes, sweep target, refund window, and release workflows match target network config. |

## Evidence and reporting

- Use `kasakame-testing` for exact lanes and commands. If Tealer is installed, scan compiled TEAL under `projects/contracts/smart_contracts/artifacts/` and treat output as candidates only.
- Run dynamic checks only on LocalNet with throwaway accounts; keep MainNet, TestNet, real wallets, and production services untouched.
- Severity anchors and report template: [`references/report-format.md`](references/report-format.md). Default output is in-conversation; write `docs/audits/<YYYY-MM-DD>-<scope>.md` only after user approval.
- Keep target source untouched during an audit and wait for explicit approval before publishing or committing findings.

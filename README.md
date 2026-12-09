# kasakame

Non-custodial crowdfunding on Algorand. Creators open campaigns with a funding goal and a deadline; backers pledge ALGO from their own wallets. The contract enforces the outcome: if the goal is met by the deadline, the creator claims the total; otherwise each backer refunds their own pledge.

Pledged funds lock in the contract, and campaign state (pledged total, deadline, outcome) is public on-chain. The application handles signed transactions only and holds no user keys or funds.

## Features

| Feature | Description |
| --- | --- |
| Trustless escrow | No custodian holds funds; the contract enforces claim or refund |
| Proof-based refunds | Each pledge is a Merkle leaf; each refund is a proof; no per-backer storage |
| O(1) settlement | Success and failure paths finalize in constant time and cost |
| Post-delete refunds | Backers refund from the vault after the campaign app is deleted |
| Registry | Only hash-verified campaigns bound to the official vault accept pledges |
| Refund window | Failed pledges stay reclaimable for 730 days, then residual sweeps to a configured target |

## How it works

| Piece | Responsibility |
| --- | --- |
| Campaign app (one per campaign) | Enforces rules; appends and nulls Merkle leaves; holds no funds |
| ClaimsVault (one, ownerless pooled escrow) | Holds all pledged ALGO pooled; pays cancels, refunds, and claims |
| Registry (one, ownerless) | Registers campaigns against the Campaign hash fixed at creation |
| Frontend | Reads state from the indexer; builds transaction groups for the wallet |
| CLI (escape hatch) | Refunds, withdrawals, claims, deletes, and vault cleanup by app ID; wallet or mnemonic signer |

A pledge is one atomic group: payment to the vault, campaign leaf append, and vault inflow record. A refund rebuilds the leaf from address, amount, and payment ID, verifies it against the stored root, nulls it in place, and pays the backer. See [`docs/architecture.md`](docs/architecture.md) and [`docs/campaign.md`](docs/campaign.md).

## Quick start

Prerequisites: Node.js LTS (v24 or newer), Docker (LocalNet only), AlgoKit CLI.

```bash
algokit project bootstrap all  # install deps for all packages
algokit localnet start         # start algod + indexer in Docker

cd projects/contracts
npm run build                  # compile contracts + generate typed clients
npm run deploy:localnet        # deploy Registry + ClaimsVault; save both app IDs in .env.localnet
npm run seed:localnet          # seed demo campaigns

cd ../frontend
# set the same two app IDs in .env.localnet (copied from .env.localnet.template)
npm run dev:localnet           # frontend on http://localhost:5173
```

Both app IDs are required: the vault checks Registry registration on a campaign's first pledge, so creation without `VITE_REGISTRY_APP_ID` leaves a campaign unable to accept pledges or delete cleanly (see [Frontend](docs/frontend.md)).

For the optional backend (wallet-signature auth, profiles/settings, and IPFS media/metadata pinning), see [`projects/backend/README.md`](projects/backend/README.md).

## Docs

| Area | Doc | Covers |
| --- | --- | --- |
| Protocol | [`docs/architecture.md`](docs/architecture.md) | System pieces, deployments, Registry upgrades, privacy boundary, tech stack |
| Protocol | [`docs/campaign.md`](docs/campaign.md) | Campaign contract state, methods, rules, and design decisions |
| Protocol | [`docs/claim-tree-protocol.md`](docs/claim-tree-protocol.md) | Claim-tree math, proofs, transaction invariants, opcode model, security analysis |
| Protocol | [`docs/limits.md`](docs/limits.md) | AVM limits, input bounds, compiled sizes, MBR, measured fees, change checklist |
| Clients | [`docs/sdk.md`](docs/sdk.md) | `@kasakame/sdk` usage, operations, events, and error contract |
| Clients | [`docs/frontend.md`](docs/frontend.md) | UI structure, wallet flow, reads, writes, metadata |
| Clients | [`docs/cli.md`](docs/cli.md) | Escape-hatch CLI: install, signers, commands, networks, self-hosting |
| Backend | [`projects/backend/README.md`](projects/backend/README.md) | Optional auth, profiles, settings, and IPFS upload service |
| Engineering | [`docs/testing.md`](docs/testing.md) | Contract, SDK, CLI, frontend, backend, and utils test lanes |
| Engineering | [`docs/ci.md`](docs/ci.md) | GitHub Actions workflows, change filters, and package releases |
| Engineering | [`docs/conventions.md`](docs/conventions.md) | Lint, format, TypeScript, naming, and code layout rules |
| Engineering | [`docs/work-tracking.md`](docs/work-tracking.md) | Issue creation, PR linking, and work-tracking automation |
| Agents | [`AGENTS.md`](AGENTS.md) & [`.agents/skills/`](.agents/skills/) | Agent instructions and repo skills (workflow, testing, structure, release, security) |

Open work is tracked in the [KasaKame project](https://github.com/orgs/kasakame/projects/1).

## Status

Live on TestNet:

- Registry: [`778736539`](https://lora.algokit.io/testnet/application/778736539/)
- ClaimsVault: [`778736545`](https://lora.algokit.io/testnet/application/778736545/)

## License

MIT. See [LICENSE](LICENSE).

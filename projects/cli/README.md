# @kasakame/cli

Escape-hatch CLI for [kasakame](https://github.com/kasakame/kasakame), a non-custodial crowdfunding dApp on Algorand. Refund, withdraw, claim, abort, delete, and clean up campaigns by app ID from a terminal using a wallet app or local mnemonic. Talks directly to public algod and indexer endpoints with no KasaKame backend required.

## Install

Node.js 24 or newer:

```bash
npm install --global @kasakame/cli
kasakame --help
```

Or run one-off with `npx @kasakame/cli --help`.

## Commands

| Command                       | Description                                                                          |
| ----------------------------- | ------------------------------------------------------------------------------------ |
| `pledges`                     | List live pledges and available actions (`--address`: mnemonic account or read-only) |
| `campaigns`                   | List created campaigns and available actions                                         |
| `refund <appId>`              | Refund live pledges from a failed campaign (before or after delete)                  |
| `withdraw <appId>`            | Cancel live pledges while a campaign is open                                         |
| `claim <appId>`               | Claim a successful campaign as its creator                                           |
| `abort <appId>`               | Abort an open campaign early as its creator so backers can refund                    |
| `delete <appId>`              | Delete a settled/empty campaign and reclaim MBR + deposit                            |
| `settle-open <appId>`         | Permissionlessly settle a failed campaign whose creator is gone                      |
| `finalize <appId>`            | Permissionlessly sweep residual and free a failed vault box after the window         |
| `release-claimed <appId>`     | Permissionlessly free a claimed campaign's vault box                                 |
| `login` / `whoami` / `logout` | Pair, inspect, or disconnect a WalletConnect v1 session (TestNet)                    |

All write commands support `--dry-run`. `refund` and `withdraw` accept `--pledge <position>` or `--all` when multiple live pledges exist.

## Quick examples

```bash
# TestNet with Pera/Defly via WalletConnect v1
kasakame login
kasakame pledges
kasakame refund <appId> --dry-run

# LocalNet or custom node with a mnemonic file (25-word Algo25 or 24-word ARC-52 + --address)
kasakame refund <appId> --network localnet --vault <vaultId> \
  --signer mnemonic --mnemonic-file ./phrase.txt --address <address>
```

TestNet embeds the default Registry (`781649237`) and ClaimsVault (`781649248`) app IDs. LocalNet and `--network custom` (`ALGOD_SERVER`, `INDEXER_SERVER`) use `--signer mnemonic` (`--mnemonic-file` or `KASAKAME_MNEMONIC`) and require `--vault`.

## Documentation

- [Full CLI reference](https://github.com/kasakame/kasakame/blob/main/docs/cli.md) (all flags, diagnostics, signers, self-hosting)
- [Repository](https://github.com/kasakame/kasakame)
- [Issues](https://github.com/kasakame/kasakame/issues)

## License

MIT. See [LICENSE](https://github.com/kasakame/kasakame/blob/main/projects/cli/LICENSE).

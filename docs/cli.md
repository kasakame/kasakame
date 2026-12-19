# CLI

`@kasakame/cli` (`kasakame` binary) is the terminal escape hatch for KasaKame: list, refund, withdraw, claim, abort, delete, and clean up campaigns by app ID using a WalletConnect wallet or local mnemonic. It talks directly to public algod and indexer endpoints with no KasaKame backend required.

## Install

Node.js 24 or newer:

```bash
npm install --global @kasakame/cli
kasakame --help
```

Or run one-off with `npx @kasakame/cli --help`.

## Commands

Every command exits non-zero on failure. All write commands support `--dry-run`, which prints the plan without submitting. During `--dry-run`, creator and backer writes open the signer to read its address, while permissionless vault cleanup writes do not open the signer. Writes reject invalid campaign states before any signing prompt. After a confirmed write, the CLI prints the confirmed round, transaction ID, and Lora explorer link (TestNet and LocalNet).

| Command | Role | Key rules |
| --- | --- | --- |
| `pledges` | Read | Lists live pledges across Registry + vault boxes. Shows actionable commands for the active signer (`settle-open` for a live cap-saturated campaign whose vault box is still open); `--address` is read-only unless a mnemonic signer is configured, where it selects the account. Keeps readable campaigns when individual pledge reads fail and notes skipped counts (exits non-zero if all reads fail). |
| `campaigns` | Read | Lists campaigns created by the signer (or `--address`; read-only unless a mnemonic signer is configured, where it selects the account). Keeps readable campaigns when individual reads fail and notes skipped counts (exits non-zero if all reads fail). |
| `refund <appId>` | Backer write | Refunds live pledges from a failed campaign (before or after delete). Rejects a missing vault box, closed refund window, or live cap-saturated campaign with an open vault box (directs to `settle-open`) before opening the wallet. Requires `--pledge <k>` or `--all` if > 1 live pledge; reports partial failures and continues remaining pledges. |
| `withdraw <appId>` | Backer write | Cancels live pledges while open before deadline (subject to final-day goal protection, checked before signing). Same `--pledge`/`--all` and partial-failure rules as `refund`. |
| `claim <appId>` | Creator write | Claims `paidIn - paidOut` after deadline on a funded campaign (creator only, once). |
| `abort <appId>` | Creator write | Aborts an open campaign before its deadline so backers can refund immediately via the vault (creator only). |
| `delete <appId>` | Creator write | Sends atomic `[Registry.unregister, Campaign.delete]` (resolves Registry from vault if `--registry` omitted; `unregister` no-ops if unregistered). Rejects live funded or live open campaigns with pledges. |
| `settle-open <appId>` | Permissionless | Marks a live failed or cap-saturated campaign's vault box `Failed` when the creator is gone; signer pays fee only. |
| `finalize <appId>` | Permissionless | Sweeps residual to `sweepTarget` and deletes a failed box after the 730-day window (or immediately when `paidIn == paidOut`); works post-delete. |
| `release-claimed <appId>` | Permissionless | Frees a claimed campaign's vault box (returns MBR to vault); missing box exits 0 without opening wallet. |
| `whoami` | Session | Prints the active signer's address. Works with a mnemonic on any network and with a stored WalletConnect session on TestNet, without reading the chain. |
| `login` / `logout` | Session | Pair or disconnect a WalletConnect v1 session (TestNet only). |

## Options

| Option | Applies to | Meaning |
| --- | --- | --- |
| `--network <testnet\|localnet\|custom>` | all | Target network (default `testnet`; `mainnet` rejected until deployed) |
| `--signer <wallet\|mnemonic>` | all | Signer (default `wallet` on TestNet, `mnemonic` otherwise) |
| `--vault <appId>` | reads, writes | ClaimsVault app ID as a uint64 (required off TestNet) |
| `--registry <appId>` | reads, writes | Registry app ID as a uint64 (optional off TestNet; omit to scan vault boxes only) |
| `--mnemonic-file <path>` | mnemonic signer | Phrase file (otherwise `KASAKAME_MNEMONIC`) |
| `--address <address>` | reads, mnemonic signer | Inspect an address read-only, or select the account when a mnemonic signer is configured; the phrase must control it |
| `--pledge <position>` | `refund`, `withdraw` | Target one 0-based live pledge (mutually exclusive with `--all`) |
| `--all` | `refund`, `withdraw` | Target every live pledge |
| `--dry-run` | all writes | Print plan without submitting |
| `--log-level <debug\|info\|warn\|error>` | all | Print SDK diagnostics at or above level to stderr |
| `--verbose` | all | Shorthand for `--log-level debug` |
| `--help`, `-h` | all | Print usage |

When a mnemonic is configured, `--address` must be controlled by it. Clear `KASAKAME_MNEMONIC` for a one-off read-only inspection: `KASAKAME_MNEMONIC= kasakame pledges --address <address>`.

## Networks

TestNet embeds Registry `781649237` and ClaimsVault `781649248` (override with `--registry`/`--vault`):

| Network | Endpoints | Deployment IDs |
| --- | --- | --- |
| `testnet` | AlgoKit TestNet defaults (AlgoNode) | Built in |
| `localnet` | `http://localhost:4001`, indexer `8980` | `--vault` required, `--registry` optional |
| `custom` | `ALGOD_SERVER`, `INDEXER_SERVER` (validated http(s) URLs; optional `*_PORT` 1–65535, `*_TOKEN`) | `--vault` required, `--registry` optional |

## Signers, errors, and diagnostics

### Wallet (TestNet default)

- `kasakame login` prints a WalletConnect v1 QR (`@perawallet/walletconnect`, 5-minute timeout) for Pera and Defly and saves the session at `~/.kasakame/walletconnect/testnet.json` (`0700` directory, `0600` file, atomic temp-file write).
- Bridge candidates come from `https://wc.perawallet.app/config.json` over a 10-second aborted fetch, must use `https:`, and fall back to `https://wallet-connect-a.perawallet.app`; stored sessions must also use an `https:` bridge.
- A rejected pairing leaves no stored session file. Signing and disconnect have timeouts; `kasakame logout` removes the local session even when bridge setup or the remote disconnect fails.
- WalletConnect v2 migration is tracked in [#55](https://github.com/kasakame/kasakame/issues/55).

### Mnemonic (explicit opt-in; required off TestNet)

- Supply the phrase with `--mnemonic-file` (regular file, mode `0600`; an empty file fails instead of using the environment) or `KASAKAME_MNEMONIC` (never a CLI argument).
- Supports **25-word Algo25** phrases (optional `--address` check) and **24-word Pera Universal Wallet** phrases (ARC-52 Peikert and Khovratovich modes, accounts 0–49; `--address` required). Phrases are lowercased and whitespace-collapsed; 24-word phrases are BIP-39 validated.
- The BIP-39 seed buffer is zeroed immediately after deriving the HD root key; key material is zeroed when the signer session closes or creation fails.

### Errors

- `src/commands/shared/error-messages.ts` maps `SdkError` types and codes (`Partial<Record<SdkErrorCode, string>>`) to short command copy.
- Dedicated copy covers mapped contract codes, creator-only contract codes, all `STATE_CODES`, wallet rejections/cancellations, and `SESSION_CODES.disconnected`; `LOOKUP_CODES` use the `lookup` type message, and other unmapped codes fall back by type or command.
- Tests gate every SDK code as mapped or explicitly listed as a fallback, and `projects/sdk/spec/consumer-literals.spec.ts` rejects raw code literals in CLI source.
- Raw TEAL traces stay hidden by default; `--log-level debug` prints `[detail]` lines.

### Verbose diagnostics

Pass `--log-level <debug|info|warn|error>` (or `--verbose` for `debug`) to stream structured JSON diagnostics (`[sdk:<level>] <event> {...}` and `[cli:<level>] <event> {...}`) to stderr. AlgoKit stays pinned to `warningConsoleLogger` so only KasaKame's structured loggers emit diagnostics; the SDK event catalog and privacy rules live in [`sdk.md#logging`](sdk.md#logging).

At `--log-level debug`, CLI lifecycle events include `cli.start`, `network.configured`, `wallet.bridge.fallback`, `session.close.failed`, `campaign.lookup.skipped`, and `cli.exit` (no mnemonics, signers, or tokens enter any event); non-lookup campaign read failures log `campaign.read.failed` at `warn`. Confirmed writes also print full group metadata and every transaction ID to stderr while stdout keeps the summary:

```text
[detail] confirmation: txCount=3 round=99 appId=42 position=0 amount=1.5 ALGO durationMs=412
[detail] tx[0]: TX0
[detail] tx[1]: TX1
[detail] tx[2]: TX2
```

Failed commands and failed leaves print `[detail]` lines to stderr after the friendly error message:

```text
Error: Another pledge or refund landed first. Retry the command.
[detail] type=contract code=proof-does-not-match-root operation=refund appId=42 txId=TX123 pc=128
[detail] message: transaction TX123: logic eval error: proof does not match root
[detail] trace:
[detail]   127: assert <--- Error
[detail] cause: Error: ...
[detail] stack:
[detail]   SdkError: ...
```

## Self-hosting

Point `--network custom` at any algod + full-history indexer (`ALGOD_SERVER` and `INDEXER_SERVER` required) with your deployment's `--vault` and `--registry` IDs ([`architecture.md#deployments`](architecture.md#deployments)).

LocalNet quick run:

```bash
algokit localnet start
cd projects/contracts && npm run build && npm run deploy:localnet

cd ../cli && npm run build
node dist/index.js pledges --network localnet --signer mnemonic \
  --mnemonic-file ./phrase.txt --vault <vaultAppId> --registry <registryAppId>
```

## Scope limits and development

- Operates on one app ID per write command, shows on-chain titles only (no IPFS fetch), and searches accounts 0–49 for 24-word phrases.
- Folder layout and `app → commands → auth` import boundaries live in [`conventions.md#cli-contracts-utils-constants`](conventions.md#cli-contracts-utils-constants).
- Offline coverage, LocalNet binary integration (`CLI_SPECS=local`), and unreleased-SDK testing live in [`testing.md#cli-tests`](testing.md#cli-tests); CI and npm publishing live in [`ci.md#workflow-build-and-test`](ci.md#workflow-build-and-test) and [`ci.md#release-workflows`](ci.md#release-workflows).
- `libsodium-wrappers-sumo` stays pinned to `0.7.15` until `@algorandfoundation/xhd-wallet-api` accepts `0.8.x` (`0.7.16` ships a broken ESM import; tracked in [#146](https://github.com/kasakame/kasakame/issues/146)).

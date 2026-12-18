# @kasakame/sdk

Chain layer for kasakame: claim-tree proofs, campaign reads, and transaction
assembly for Algorand. The SDK builds unsigned transactions and transaction
groups; the wallet or CLI signer keeps the keys. It never holds keys or funds.

The package ships the generated typed clients, so consumers do not need the contract artifacts.

## Install

Node.js 24 or newer, ESM.

```bash
npm install @kasakame/sdk
```

## Usage

### Configure once

```ts
import { configureSdk } from '@kasakame/sdk'

// Named network preset ('testnet' | 'localnet' | 'mainnet'):
configureSdk({
  network: 'testnet',
  registryAppId: 781649237n,
  vaultAppId: 781649248n,
})

// Or custom algod + indexer endpoints:
configureSdk({
  algod: { server: 'https://testnet-api.algonode.cloud', port: 443, token: '' },
  indexer: { server: 'https://testnet-idx.algonode.cloud', port: 443, token: '' },
  registryAppId: 781649237n,
  vaultAppId: 781649248n,
})
```

Pass `indexerFallbacks` to try extra indexer hosts; when a read fails with a
network error, the SDK rotates to the next endpoint and retries once.

Every read and write uses that session. Reads go through the indexer; writes
build transaction groups for the caller's `WalletSession`.

### Read and write

```ts
import { fetchChainTimestamp, fetchCampaign, listCampaigns, pledge } from '@kasakame/sdk'

const now = await fetchChainTimestamp()
const campaign = await fetchCampaign(appId, now)
const { campaigns, nextOffset } = await listCampaigns(address, { limit: 24 })

await pledge(appId, { address, signer }, amountMicroAlgos)
```

`listCampaigns` pages with `offset`/`limit` (1-50), filters by display `status`,
and skips campaigns whose creator is listed in `hiddenCreators`. It returns
`nextOffset` when another page exists. Campaign views include optional
`startsAtSeconds`, `hardCapMicroAlgos`, and derived `remainingCapacityMicroAlgos`
when scheduled or capped.

### Campaign lifecycle

The write helpers cover the full campaign flow: `createCampaign`,
`registerCampaign`, `pledge`, `cancelPledge`, `refund`, `claim`,
`abortCampaign`, and `deleteCampaign`. The permissionless helpers `settleOpen`,
`releaseClaimed`, and `finalize` clean up campaigns and recover vault boxes when
the creator is gone. `pledgeGroup` and `refundGroup` return the unsigned groups
when an external composer needs to add transactions before sending.

`createCampaign` checks the configured Registry against the contract programs
in this package before it builds the group, so a version mismatch fails before
a wallet approval. Pass optional `{ startsAtSeconds, hardCapMicroAlgos }` to
schedule a delayed launch or enforce a funding cap (`0n` or omitted opens
immediately and leaves the campaign uncapped). When the follow-up registration
fails, the result carries the classified failure in `registration.error` (type,
code, tx id, and message); the SDK logs one `campaign.register.failed` for that
step. A landed registration is `{ ok: true, txIds }`; a skipped one is
`{ ok: true, skipped: true, reason }`.

### Results, errors, and logs

Every write resolves with a `WriteConfirmation` that carries the transaction
ids, the confirmed round, and the operation's app id, position, or amount.
Failures reject with `SdkError`, which preserves the original message and adds
a stable `type`, `code`, `operation`, and `appId`; `code` is the typed
`SdkErrorCode` union and `classifyError` applies the same classification to
an arbitrary failure. Each operation declares the error families and codes it
can produce; contract codes come from the generated per-method map.
Missing campaign and vault-box reads reject with `type: 'lookup'` and a code
from `LOOKUP_CODES`; expected lookups are logged as skips.

Pass a logger to `configureSdk` to receive structured events, and wrap a sink
with `createLevelLogger` to filter by severity. The event names, levels, context
keys, and privacy rules are in the [SDK event catalog](https://github.com/kasakame/kasakame/blob/main/docs/sdk.md#logging).
Logs never include keys or mnemonics.

## Documentation

- [SDK documentation](https://github.com/kasakame/kasakame/blob/main/docs/sdk.md)

## License

MIT. See [LICENSE](https://github.com/kasakame/kasakame/blob/main/projects/sdk/LICENSE).

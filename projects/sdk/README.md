# @kasakame/sdk

Chain layer for kasakame: claim-tree proofs, campaign reads, and transaction
assembly for Algorand. The SDK builds unsigned transactions and groups for a
caller-supplied `WalletSession` and never holds keys or funds.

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
network error, the SDK rotates to the next endpoint, clears session caches, and
retries once.

Every read and write uses that session. Campaign reads query algod first for
live applications and fall back to the indexer for deleted-campaign history;
claim-tree replay reads the indexer, and live vault, registration, and clock
state read algod. Writes build transaction groups for the caller's
`WalletSession`.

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

`fetchMyPledges(address)` discovers the campaigns a viewer pledged to from their
paginated ClaimsVault transaction history and returns a `Map<bigint, BackerLeaf[]>`
of live leaves. It replays only the discovered campaigns instead of the whole
registry; each entry matches `fetchMyLeaves` and its sum matches `fetchMyPledgeTotal`.

### Campaign lifecycle

Write helpers: `createCampaign`, `registerCampaign`, `pledge`, `cancelPledge`,
`refund`, `claim`, `abortCampaign`, and `deleteCampaign`. The permissionless
helpers `settleOpen`, `releaseClaimed`, and `finalize` clean up campaigns and
recover vault boxes when the creator is gone. `pledgeGroup` and `refundGroup`
return the unsigned groups when an external composer needs to add transactions
before sending.

`createCampaign` checks the configured Registry against the contract programs
in this package before it builds the group, so a version mismatch fails before
a wallet approval. Pass optional `{ startsAtSeconds, hardCapMicroAlgos }` to
schedule a delayed launch or enforce a funding cap (`0n` or omitted opens
immediately and leaves the campaign uncapped). Follow-up registration returns
`{ ok: true, txIds }`, `{ ok: true, skipped: true, reason }`
(`REGISTRATION_SKIP_REASONS`), or `{ ok: false, error }` without throwing,
logging one `campaign.register.failed` on failure.

### Program hash and selectors

`campaignProgramHash(approval, clear)` computes the 32-byte program hash the
Registry verifies at `register`. The exported `SELECTOR_*` constants
(`SELECTOR_CREATE`, `SELECTOR_PLEDGE`, `SELECTOR_CANCEL`, `SELECTOR_REFUND`,
`SELECTOR_CAMPAIGN_CLAIM`, `SELECTOR_ABORT`, `SELECTOR_DELETE`,
`SELECTOR_VAULT_REFUND`, and `SELECTOR_REGISTER`) identify lifecycle ABI calls
for downstream indexers and watchers.

### Results, errors, and logs

Every write resolves with a `WriteConfirmation` carrying the transaction ids,
the confirmed round, and the operation's app id, position, or amount. Failures
reject with `SdkError` (`type`, typed `code`, `operation`, `appId`, and the
original message), and `classifyError` applies the same classification to any
thrown error or plain object carrying a non-empty string `message` or `name`.
Compare error codes and vault-box status bytes through the exported maps
(`CONTRACT_CODES`, `LOOKUP_CODES`, `VALIDATION_CODES`, `STATE_CODES`,
`REGISTRY_CODES`, `WALLET_CODES`, `SESSION_CODES`, `NETWORK_CODES`, and
`VAULT_BOX_STATUS`); missing campaign and vault-box reads reject with
`type: 'lookup'` and log skips.

Pass a logger to `configureSdk` to receive structured events, and wrap a sink
with `createLevelLogger` to filter by severity. The event names, levels, context
keys, and privacy rules are in the [SDK event catalog](https://github.com/kasakame/kasakame/blob/main/docs/sdk.md#logging).
Logs never include keys or mnemonics.

## Documentation

- [SDK documentation](https://github.com/kasakame/kasakame/blob/main/docs/sdk.md)

## License

MIT. See [LICENSE](https://github.com/kasakame/kasakame/blob/main/projects/sdk/LICENSE).

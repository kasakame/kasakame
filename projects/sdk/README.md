# @kasakame/sdk

Chain layer for kasakame: claim-tree proofs, campaign reads, and transaction
assembly for Algorand. The SDK builds unsigned transactions and transaction
groups; the wallet or CLI signer keeps the keys. It never holds keys or funds.

The package ships the generated typed clients, so consumers do not need the contract artifacts.

## Install

```bash
npm install @kasakame/sdk @kasakame/constants @algorandfoundation/algokit-utils
```

Node.js 24 or newer, ESM. The SDK declares
`@kasakame/constants@^0.2.0` and `@algorandfoundation/algokit-utils@^9.0.0` as
peer dependencies; install them alongside the SDK. `algokit-utils` stays a peer
because the SDK uses the `AlgorandClient` you pass to `configureSdk`, and a
second copy can mismatch types and runtime classes.

## Usage

### Configure once

```ts
import { configureSdk } from '@kasakame/sdk'
import { AlgorandClient } from '@algorandfoundation/algokit-utils'

const algorand = AlgorandClient.fromConfig({
  algodConfig: { server, port, token },
  indexerConfig: { server, port, token },
})

configureSdk({
  algorand,
  registryAppId: 778736539n,
  vaultAppId: 778736545n,
})
```

Every read and write uses that session. Reads go through the indexer; writes
build transaction groups for the caller's `WalletSession`.

### Read and write

```ts
import { fetchChainTimestamp, fetchCampaign, listCampaigns, pledge } from '@kasakame/sdk'

const now = await fetchChainTimestamp()
const campaign = await fetchCampaign(appId, now)
const { campaigns } = await listCampaigns(address)

await pledge(appId, { address, signer }, amountMicroAlgos)
```

### Campaign lifecycle

The write helpers cover the full campaign flow: `createCampaign`,
`registerCampaign`, `pledge`, `cancelPledge`, `refund`, `claim`, and
`deleteCampaign`. The permissionless helpers `settleOpen`, `releaseClaimed`,
and `finalize` clean up campaigns and recover vault boxes when the creator is
gone.

`createCampaign` checks the configured Registry against the contract programs
in this package before it builds the group, so a version mismatch fails before
a wallet approval. When the follow-up registration fails, the result carries the
classified failure in `registration.error` (type, code, tx id, and message); the
SDK logs one `campaign.register.failed` for that step. A landed registration is
`{ ok: true, txIds }`; a skipped one is `{ ok: true, skipped: true, reason }`.

### Results, errors, and logs

Every write resolves with a `WriteConfirmation` that carries the transaction
ids, the confirmed round, and the operation's app id, position, or amount.
Failures reject with `SdkError`, which preserves the original message and adds
a stable `type`, `code`, `operation`, and `appId`; `code` is the typed
`SdkErrorCode` union and `classifyError` applies the same classification to
an arbitrary failure. Each operation declares the error families and codes it
can produce; contract codes come from the generated per-method map.
Missing campaign and vault-box reads reject with `type: 'lookup'` and a code
from `LOOKUP_ERROR_CODES`; expected lookups are logged as skips, not failures.

Pass a logger to `configureSdk` to receive structured events, and wrap a sink
with `createLevelLogger` to filter by severity. The event names, levels, context
keys, and privacy rules are in the [SDK event catalog](https://github.com/kasakame/kasakame/blob/main/docs/sdk.md#logging).
Logs never include keys or mnemonics.

### Behavior spec

The [generated SDK spec](https://github.com/kasakame/kasakame/blob/main/projects/sdk/sdk-spec.yaml)
lists every public export and operation with its signature, events, declared
errors, and contract methods. It is generated from the TypeScript source and
checked in CI.

## Documentation

- [SDK documentation](https://github.com/kasakame/kasakame/blob/main/docs/sdk.md)
- [Repository](https://github.com/kasakame/kasakame)
- [Issues](https://github.com/kasakame/kasakame/issues)

## License

MIT. See [LICENSE](https://github.com/kasakame/kasakame/blob/main/projects/sdk/LICENSE).

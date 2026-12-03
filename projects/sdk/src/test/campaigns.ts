import algosdk from 'algosdk'

const ZERO_ADDRESS = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY5HFKQ'

/**
 * Build an indexer teal uint value.
 *
 * @param value The uint value.
 * @returns The indexer teal value.
 */
export function tealUint(value: bigint): algosdk.indexerModels.TealValue {
  return new algosdk.indexerModels.TealValue({ bytes: new Uint8Array(), type: 2, uint: value })
}

/**
 * Build an indexer teal bytes value.
 *
 * @param value The bytes value.
 * @returns The indexer teal value.
 */
export function tealBytes(value: Uint8Array): algosdk.indexerModels.TealValue {
  return new algosdk.indexerModels.TealValue({ bytes: value, type: 1, uint: 0n })
}

/**
 * Build an indexer global-state key/value pair.
 *
 * @param key The global-state key.
 * @param value The global-state value.
 * @returns The indexer key/value pair.
 */
export function kv(key: string, value: algosdk.indexerModels.TealValue): algosdk.indexerModels.TealKeyValue {
  return new algosdk.indexerModels.TealKeyValue({ key: new TextEncoder().encode(key), value })
}

/**
 * Build indexer application params from a global-state list.
 *
 * @param globalState The global-state entries.
 * @returns The indexer application params.
 */
export function appParams(globalState: algosdk.indexerModels.TealKeyValue[]): algosdk.indexerModels.ApplicationParams {
  return new algosdk.indexerModels.ApplicationParams({
    approvalProgram: new Uint8Array(),
    clearStateProgram: new Uint8Array(),
    globalState,
  })
}

/** Overrides for the standard campaign application fixture. */
export interface CampaignAppOverrides {
  id?: bigint
  creator?: string
  title?: string
  metadataUri?: string
  goal?: bigint
  deadline?: bigint
  raised?: bigint
  status?: bigint
  root?: Uint8Array
  n?: bigint
}

/**
 * Build a campaign application with the decoded global state the read model expects.
 *
 * @param overrides The fixture overrides.
 * @returns The indexer application.
 */
export function campaignApp(overrides: CampaignAppOverrides = {}): algosdk.indexerModels.Application {
  const globalState = [
    kv('creator', tealBytes(algosdk.decodeAddress(overrides.creator ?? ZERO_ADDRESS).publicKey)),
    kv('title', tealBytes(new TextEncoder().encode(overrides.title ?? 'My first novel'))),
    kv('metadataUri', tealBytes(new TextEncoder().encode(overrides.metadataUri ?? 'ipfs://QmExample'))),
    kv('goal', tealUint(overrides.goal ?? 10_000_000n)),
    kv('deadline', tealUint(overrides.deadline ?? 2_000n)),
    kv('raised', tealUint(overrides.raised ?? 5_000_000n)),
    kv('status', tealUint(overrides.status ?? 0n)),
    kv('root', tealBytes(overrides.root ?? new Uint8Array(32))),
    kv('n', tealUint(overrides.n ?? 0n)),
  ]
  return new algosdk.indexerModels.Application({
    id: overrides.id ?? 42n,
    params: new algosdk.indexerModels.ApplicationParams({
      approvalProgram: new Uint8Array(),
      clearStateProgram: new Uint8Array(),
      globalState,
    }),
  })
}

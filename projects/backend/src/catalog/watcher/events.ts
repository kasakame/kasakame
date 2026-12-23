import algosdk from 'algosdk'

// Local copies: @kasakame/sdk does not export its selector table or uint64 decoder.
const SELECTOR_BYTES = 4
const UINT64_BYTES = 8
const BYTE_SHIFT = BigInt(UINT64_BYTES)

function methodSelector(signature: string): string {
  return Buffer.from(algosdk.ABIMethod.fromSignature(signature).getSelector()).toString('hex')
}

const SELECTOR_CREATE = methodSelector('create(uint64,byte[],byte[],uint64,uint64,uint64,uint64)void')
const SELECTOR_PLEDGE = methodSelector('pledge(pay,byte[])void')
const SELECTOR_CANCEL = methodSelector('cancelPledge(uint64,uint64,byte[32],byte[])void')
const SELECTOR_REFUND = methodSelector('refund(uint64,uint64,byte[32],byte[])void')
const SELECTOR_CLAIM = methodSelector('claim()void')
const SELECTOR_ABORT = methodSelector('abort()void')
const SELECTOR_DELETE = methodSelector('delete()void')
const SELECTOR_VAULT_REFUND = methodSelector('refund(uint64,uint64,uint64,byte[32],byte[])void')
const SELECTOR_REGISTER = methodSelector('register(uint64,pay)void')

/** Lifecycle and discovery event types classified from confirmed transactions. */
type LifecycleEventType = 'created' | 'pledged' | 'cancelled' | 'aborted' | 'claimed' | 'refunded' | 'deleted' | 'registered'

/** Lifecycle event types stored after registry registrations are normalized to created events. */
type NormalizedLifecycleEventType = Exclude<LifecycleEventType, 'registered'>

/** Lifecycle event stored after registry registrations are normalized to created events. */
type NormalizedLifecycleEvent = Extract<LifecycleEvent, { type: NormalizedLifecycleEventType }>

/** One campaign lifecycle transition or discovery call observed in a confirmed transaction. */
type LifecycleEvent = {
  [T in LifecycleEventType]: { appId: bigint; type: T; txId: string; round: bigint; timestamp: bigint }
}[LifecycleEventType]

/** Minimal indexer transaction shape needed to classify campaign lifecycle calls. */
interface IndexerTransaction {
  id?: string
  createdApplicationIndex?: bigint
  confirmedRound?: bigint
  roundTime?: number
  intraRoundOffset?: number
  applicationTransaction?: {
    applicationId: bigint
    onCompletion?: string
    applicationArgs?: Uint8Array[]
  }
}

function selectorOf(args: Uint8Array[] | undefined): string | undefined {
  const first = args?.[0]
  if (first === undefined || first.length < SELECTOR_BYTES) return undefined
  return Buffer.from(first.subarray(0, SELECTOR_BYTES)).toString('hex')
}

function decodeUint64(bytes: Uint8Array | undefined): bigint | undefined {
  if (bytes?.length !== UINT64_BYTES) return undefined
  let value = 0n
  for (const byte of bytes) value = (value << BYTE_SHIFT) | BigInt(byte)
  return value
}

function lifecycleType(callSelector: string): Exclude<LifecycleEvent['type'], 'registered'> | undefined {
  switch (callSelector) {
    case SELECTOR_PLEDGE:
      return 'pledged'
    case SELECTOR_CANCEL:
      return 'cancelled'
    case SELECTOR_REFUND:
      return 'refunded'
    case SELECTOR_CLAIM:
      return 'claimed'
    case SELECTOR_ABORT:
      return 'aborted'
    default:
      return undefined
  }
}

/**
 * Whether a transaction is a top-level `abort()` call targeting one campaign app.
 *
 * @param transaction Indexer transaction.
 * @param appId Campaign application id.
 * @returns True when the call targets the campaign with the abort selector.
 */
function isAbortCall(transaction: IndexerTransaction, appId: bigint): boolean {
  const appCall = transaction.applicationTransaction
  return appCall?.applicationId === appId && appCall.onCompletion === 'noop' && selectorOf(appCall.applicationArgs) === SELECTOR_ABORT
}

function classifyCreate(
  transaction: IndexerTransaction,
  appCall: NonNullable<IndexerTransaction['applicationTransaction']> | undefined,
  callSelector: string | undefined,
  vaultAppId: bigint,
  base: Omit<LifecycleEvent, 'appId' | 'type'>,
): LifecycleEvent | undefined {
  if (transaction.createdApplicationIndex === undefined || callSelector !== SELECTOR_CREATE) return undefined
  if (appCall?.onCompletion !== 'noop' || decodeUint64(appCall.applicationArgs?.[1]) !== vaultAppId) return undefined
  return { ...base, appId: transaction.createdApplicationIndex, type: 'created' }
}

function classifyVaultRefund(
  appCall: NonNullable<IndexerTransaction['applicationTransaction']>,
  vaultAppId: bigint,
  base: Omit<LifecycleEvent, 'appId' | 'type'>,
): LifecycleEvent | undefined {
  if (appCall.applicationId !== vaultAppId) return undefined
  const campaignId = decodeUint64(appCall.applicationArgs?.[1])
  return campaignId === undefined ? undefined : { ...base, appId: campaignId, type: 'refunded' }
}

function classifyRegister(
  appCall: NonNullable<IndexerTransaction['applicationTransaction']>,
  registryAppId: bigint,
  base: Omit<LifecycleEvent, 'appId' | 'type'>,
): LifecycleEvent | undefined {
  if (appCall.applicationId !== registryAppId) return undefined
  const campaignId = decodeUint64(appCall.applicationArgs?.[1])
  return campaignId === undefined ? undefined : { ...base, appId: campaignId, type: 'registered' }
}

/** Deployment app ids used to recognize vault refunds and Registry registrations. */
interface DeploymentIds {
  vaultAppId: bigint
  registryAppId: bigint
}

/**
 * Classify one confirmed transaction into a lifecycle or discovery event.
 *
 * @param transaction Indexer transaction.
 * @param round Confirmed round.
 * @param timestamp Block timestamp in seconds.
 * @param txId Transaction id or synthesized fallback.
 * @param deployment Configured ClaimsVault and Registry app ids.
 * @returns The lifecycle event, or undefined when the transaction is unrelated.
 */
function classifyTransaction(
  transaction: IndexerTransaction,
  round: bigint,
  timestamp: bigint,
  txId: string,
  deployment: DeploymentIds,
): LifecycleEvent | undefined {
  const appCall = transaction.applicationTransaction
  const callSelector = selectorOf(appCall?.applicationArgs)
  const base = { txId, round, timestamp }
  if (transaction.createdApplicationIndex !== undefined || callSelector === SELECTOR_CREATE) {
    // Only campaigns created against this deployment's ClaimsVault belong to the catalog.
    return classifyCreate(transaction, appCall, callSelector, deployment.vaultAppId, base)
  }
  if (appCall === undefined || callSelector === undefined) return undefined
  if (callSelector === SELECTOR_DELETE) {
    return appCall.onCompletion === 'delete' ? { ...base, appId: appCall.applicationId, type: 'deleted' } : undefined
  }
  if (appCall.onCompletion !== 'noop') return undefined
  if (callSelector === SELECTOR_REGISTER) return classifyRegister(appCall, deployment.registryAppId, base)
  if (callSelector === SELECTOR_VAULT_REFUND) return classifyVaultRefund(appCall, deployment.vaultAppId, base)
  const type = lifecycleType(callSelector)
  return type === undefined ? undefined : { ...base, appId: appCall.applicationId, type }
}

export { classifyTransaction, isAbortCall }
export type { DeploymentIds, IndexerTransaction, LifecycleEvent, LifecycleEventType, NormalizedLifecycleEvent }

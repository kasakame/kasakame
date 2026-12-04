import type {
  LookupSkipReason,
  SdkDeploymentOperation,
  SdkErrorCode,
  SdkErrorType,
  SdkOperation,
  SdkReadOperation,
  SdkWriteOperation,
} from '../errors.js'

/** Which read and write maps an operation belongs to. */
export type OperationKind = 'read' | 'write' | 'deployment'

/** Why a registration skipped. */
export type RegistrationSkipReason = 'no-registry' | 'already-registered'

/** Why an operation skipped because no Registry is configured. */
export type NoRegistrySkipReason = Extract<RegistrationSkipReason, 'no-registry'>

/** Why the deployment check ran without reading the Registry. */
export type DeploymentSkipReason = NoRegistrySkipReason

/** Nested error object every failure event carries. */
export interface FailureEventError {
  type: SdkErrorType
  code?: SdkErrorCode
  txId?: string
  message: string
  name: string
}

/** Context every failure event carries. */
export interface FailureEventContext extends Record<string, unknown> {
  appId?: string
  durationMs?: number
  error: FailureEventError
}

/** Context a read or deployment skip event carries; `reason` is absent when the event has none. */
export interface ReadSkipEventContext extends Record<string, unknown> {
  appId?: string
  reason?: LookupSkipReason | DeploymentSkipReason
}

/** Context a write skip event carries. */
export interface WriteSkipEventContext extends Record<string, unknown> {
  appId: string
  reason: RegistrationSkipReason
}

/** The events one public operation can log. */
export interface OperationEvent {
  /** Which read and write maps the operation belongs to. */
  kind: OperationKind
  /** Event logged before a send. */
  request?: string
  /** Event logged when the operation succeeds. */
  success?: string
  /** Event logged when the operation fails. */
  failure: string
  /** Event logged when the operation performs no work; `reason` says whether its context carries the reason. */
  skip?: { event: string; reason: boolean }
  /** Event logged when a proof-carrying write rebuilds its proof after a concurrent write. */
  retry?: string
}

/** Every public operation and the events it logs. */
export const OPERATIONS = {
  createCampaign: {
    kind: 'write',
    request: 'campaign.create.requested',
    success: 'campaign.create.created',
    failure: 'campaign.create.failed',
  },
  registerCampaign: {
    kind: 'write',
    request: 'campaign.register.requested',
    success: 'campaign.register.registered',
    failure: 'campaign.register.failed',
    skip: { event: 'campaign.register.skipped', reason: true },
  },
  verifyDeployment: {
    kind: 'deployment',
    success: 'deployment.verified',
    failure: 'deployment.failed',
    skip: { event: 'deployment.skipped', reason: true },
  },
  pledge: {
    kind: 'write',
    request: 'pledge.requested',
    success: 'pledge.confirmed',
    failure: 'pledge.failed',
    retry: 'pledge.proof-retry',
  },
  cancelPledge: {
    kind: 'write',
    request: 'pledge.cancel.requested',
    success: 'pledge.cancel.confirmed',
    failure: 'pledge.cancel.failed',
    retry: 'pledge.cancel.proof-retry',
  },
  refund: {
    kind: 'write',
    request: 'refund.requested',
    success: 'refund.confirmed',
    failure: 'refund.failed',
    retry: 'refund.proof-retry',
  },
  claim: {
    kind: 'write',
    request: 'claim.requested',
    success: 'claim.confirmed',
    failure: 'claim.failed',
  },
  deleteCampaign: {
    kind: 'write',
    request: 'campaign.delete.requested',
    success: 'campaign.delete.confirmed',
    failure: 'campaign.delete.failed',
  },
  settleOpen: {
    kind: 'write',
    request: 'vault.settle-open.requested',
    success: 'vault.settle-open.confirmed',
    failure: 'vault.settle-open.failed',
  },
  releaseClaimed: {
    kind: 'write',
    request: 'vault.release-claimed.requested',
    success: 'vault.release-claimed.confirmed',
    failure: 'vault.release-claimed.failed',
  },
  finalize: {
    kind: 'write',
    request: 'vault.finalize.requested',
    success: 'vault.finalize.confirmed',
    failure: 'vault.finalize.failed',
  },
  fetchChainTimestamp: { kind: 'read', success: 'chain.timestamp', failure: 'chain.timestamp.failed' },
  fetchCampaignHeader: {
    kind: 'read',
    success: 'campaign.header',
    failure: 'campaign.header.failed',
    skip: { event: 'campaign.header.skipped', reason: true },
  },
  getCampaign: {
    kind: 'read',
    success: 'campaign.read',
    failure: 'campaign.read.failed',
    skip: { event: 'campaign.read.skipped', reason: true },
  },
  listCampaigns: { kind: 'read', success: 'campaigns.list', failure: 'campaigns.list.failed' },
  fetchMyLeaves: { kind: 'read', success: 'leaves.read', failure: 'leaves.read.failed' },
  fetchMyPledge: { kind: 'read', success: 'pledge.read', failure: 'pledge.read.failed' },
  loadTree: { kind: 'read', success: 'tree.load', failure: 'tree.load.failed' },
  fetchPledges: { kind: 'read', success: 'pledges.read', failure: 'pledges.read.failed' },
  fetchSpends: { kind: 'read', success: 'spends.read', failure: 'spends.read.failed' },
  fetchVaultBox: {
    kind: 'read',
    success: 'vault.box',
    failure: 'vault.box.failed',
    skip: { event: 'vault.box.missing', reason: false },
  },
  fetchVaultConfig: { kind: 'read', success: 'vault.config', failure: 'vault.config.failed' },
  fetchRegisteredCampaignIds: { kind: 'read', success: 'registry.scan', failure: 'registry.scan.failed' },
  enumerateCampaigns: { kind: 'read', success: 'campaigns.enumerate', failure: 'campaigns.enumerate.failed' },
  isRegistered: {
    kind: 'read',
    success: 'registry.is-registered',
    failure: 'registry.is-registered.failed',
    skip: { event: 'registry.is-registered.skipped', reason: true },
  },
} as const satisfies Record<SdkOperation, OperationEvent>

type NamesWith<K extends SdkOperation, F extends keyof OperationEvent> = {
  [N in K]: F extends keyof (typeof OPERATIONS)[N] ? N : never
}[K]

/** Write operations that log a request event. */
export type SendOperation = NamesWith<SdkWriteOperation, 'request'>
/** Write operations that log a skip event. */
export type SkipOperation = NamesWith<SdkWriteOperation, 'skip'>
/** Write operations that log a proof-retry event. */
export type ProofRetryOperation = NamesWith<SdkWriteOperation, 'retry'>

// Object.keys drops the literal key type; the table declaration checks the full operation set.
// eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- the table satisfies the complete operation record.
const OPERATION_NAMES = Object.keys(OPERATIONS) as SdkOperation[]

/**
 * The operations in one or more kinds.
 *
 * @param kinds The operation kinds to keep.
 * @returns The matching operation names.
 */
function namesOf(...kinds: readonly OperationKind[]): SdkOperation[] {
  return OPERATION_NAMES.filter((name) => kinds.includes(OPERATIONS[name].kind))
}

/**
 * Pick one event from every named operation.
 *
 * @param names The operations to read.
 * @param pick The event to pick from each entry.
 * @returns The event names keyed by operation.
 */
function pickEvents(
  names: readonly SdkOperation[],
  pick: (event: OperationEvent) => string | undefined,
): Readonly<Record<SdkOperation, string>> {
  const events: Record<string, string> = {}
  for (const name of names) {
    const event = pick(OPERATIONS[name])
    /* v8 ignore next 2 */
    if (event === undefined) throw new Error(`operation ${name} has no event`)
    events[name] = event
  }
  // Every requested key is filled above; the loop cannot express that to the type system.
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- every key is filled or the loop throws.
  return events as Readonly<Record<SdkOperation, string>>
}

/**
 * The named operations that declare a skip event.
 *
 * @param names The operations to filter.
 * @returns The matching operation names.
 */
function skipping(names: readonly SdkOperation[]): SdkOperation[] {
  return names.filter((name) => {
    const event: OperationEvent = OPERATIONS[name]
    return event.skip !== undefined
  })
}

/**
 * The named operations that declare a proof-retry event.
 *
 * @param names The operations to filter.
 * @returns The matching operation names.
 */
function retrying(names: readonly SdkOperation[]): SdkOperation[] {
  return names.filter((name) => {
    const event: OperationEvent = OPERATIONS[name]
    return event.retry !== undefined
  })
}

/**
 * Pick the skip event from every named operation that has one.
 *
 * @param names The operations to read.
 * @returns The skip events keyed by operation.
 */
function pickSkips(names: readonly SdkOperation[]): Readonly<Partial<Record<SdkOperation, { event: string; reason: boolean }>>> {
  const skips: Partial<Record<SdkOperation, { event: string; reason: boolean }>> = {}
  for (const name of names) {
    const event: OperationEvent = OPERATIONS[name]
    const { skip } = event
    if (skip !== undefined) skips[name] = { event: skip.event, reason: skip.reason }
  }
  return skips
}

/** The send operations that emit a request event. */
export const WRITE_REQUESTED: Readonly<Record<SendOperation, string>> = pickEvents(namesOf('write'), (event) => event.request)

/** The success event for every write. */
export const WRITE_SUCCESS: Readonly<Record<SdkWriteOperation, string>> = pickEvents(namesOf('write'), (event) => event.success)

/** The failure event for every write. */
export const WRITE_FAILED: Readonly<Record<SdkWriteOperation, string>> = pickEvents(namesOf('write'), (event) => event.failure)

/** The skip event for writes that can intentionally send nothing. */
export const WRITE_SKIPPED: Readonly<Record<SkipOperation, string>> = pickEvents(skipping(namesOf('write')), (event) => event.skip?.event)

/** The success event for every public read and the deployment check. */
export const READ_SUCCESS: Readonly<Record<SdkReadOperation | SdkDeploymentOperation, string>> = pickEvents(
  namesOf('read', 'deployment'),
  (event) => event.success,
)

/** The failure event for every public read and the deployment check. */
export const READ_FAILED: Readonly<Record<SdkReadOperation | SdkDeploymentOperation, string>> = pickEvents(
  namesOf('read', 'deployment'),
  (event) => event.failure,
)

/** The skip event for reads and the deployment check. `reason` adds the skip reason to the context. */
export const READ_SKIP_EVENTS: Readonly<Partial<Record<SdkReadOperation | SdkDeploymentOperation, { event: string; reason: boolean }>>> =
  pickSkips(namesOf('read', 'deployment'))

/** The retry a proof-carrying write logs when a concurrent write moved the tree. */
export const PROOF_RETRY_EVENTS: Readonly<Record<ProofRetryOperation, string>> = pickEvents(
  retrying(namesOf('write')),
  (event) => event.retry,
)

/**
 * The failure event for a classified error.
 *
 * @param operation The operation.
 * @returns The frozen failure event name.
 */
export function failureEventFor(operation: SdkOperation): string {
  return OPERATIONS[operation].failure
}

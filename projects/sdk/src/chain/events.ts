import type { LookupSkipReason, SdkDeploymentOperation, SdkErrorCode, SdkErrorType, SdkReadOperation } from '../errors.js'
import type { EventLevel, EventSpec, FailureEventSpec, FixedEventSpec, SdkEventName } from '../events.js'
import type { OperationEvent, OperationKind, SdkOperation, SdkWriteOperation } from '../operations.js'
import { OPERATIONS } from '../operations.js'

export { OPERATIONS }
export type { OperationEvent, OperationKind }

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

type NamesWith<K extends SdkOperation, F extends keyof OperationEvent> = {
  [N in K]: F extends keyof (typeof OPERATIONS)[N] ? N : never
}[K]

/** Write operations that log a request event. */
export type SendOperation = NamesWith<SdkWriteOperation, 'request'>
/** Write operations that log a skip event. */
export type SkipOperation = NamesWith<SdkWriteOperation, 'skip'>
/** Write operations that log a proof-retry event. */
export type ProofRetryOperation = NamesWith<SdkWriteOperation, 'retry'>

// Object.keys drops the literal key type; the table keys are the operation set.
// eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- the assertion restores the literal key union.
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
function pickEvents<Level extends EventLevel>(
  names: readonly SdkOperation[],
  pick: (event: OperationEvent) => EventSpec<SdkEventName, Level> | undefined,
): Readonly<Record<SdkOperation, EventSpec<SdkEventName, Level>>> {
  const events: Record<string, EventSpec<SdkEventName, Level>> = {}
  for (const name of names) {
    const event = pick(OPERATIONS[name])
    /* v8 ignore next 2 */
    if (event === undefined) throw new Error(`operation ${name} has no event`)
    events[name] = event
  }
  // Every requested key is filled above; the loop cannot express that to the type system.
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- every key is filled or the loop throws.
  return events as Readonly<Record<SdkOperation, EventSpec<SdkEventName, Level>>>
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
function pickSkips(names: readonly SdkOperation[]): Readonly<Partial<Record<SdkOperation, { event: FixedEventSpec; reason: boolean }>>> {
  const skips: Partial<Record<SdkOperation, { event: FixedEventSpec; reason: boolean }>> = {}
  for (const name of names) {
    const event: OperationEvent = OPERATIONS[name]
    const { skip } = event
    if (skip !== undefined) skips[name] = { event: skip.event, reason: skip.reason }
  }
  return skips
}

/** The send operations that emit a request event. */
export const WRITE_REQUESTED: Readonly<Record<SendOperation, FixedEventSpec>> = pickEvents(namesOf('write'), (event) => event.request)

/** The success event for every write. */
export const WRITE_SUCCESS: Readonly<Record<SdkWriteOperation, FixedEventSpec>> = pickEvents(namesOf('write'), (event) => event.success)

/** The failure event for every write. */
export const WRITE_FAILED: Readonly<Record<SdkWriteOperation, FailureEventSpec>> = pickEvents(namesOf('write'), (event) => event.failure)

/** The skip event for writes that can intentionally send nothing. */
export const WRITE_SKIPPED: Readonly<Record<SkipOperation, FixedEventSpec>> = pickEvents(
  skipping(namesOf('write')),
  (event) => event.skip?.event,
)

/** The success event for every public read and the deployment check. */
export const READ_SUCCESS: Readonly<Record<SdkReadOperation | SdkDeploymentOperation, FixedEventSpec>> = pickEvents(
  namesOf('read', 'deployment'),
  (event) => event.success,
)

/** The failure event for every public read and the deployment check. */
export const READ_FAILED: Readonly<Record<SdkReadOperation | SdkDeploymentOperation, FailureEventSpec>> = pickEvents(
  namesOf('read', 'deployment'),
  (event) => event.failure,
)

/** The skip event for reads and the deployment check. `reason` adds the skip reason to the context. */
export const READ_SKIP_EVENTS: Readonly<
  Partial<Record<SdkReadOperation | SdkDeploymentOperation, { event: FixedEventSpec; reason: boolean }>>
> = pickSkips(namesOf('read', 'deployment'))

/** The retry a proof-carrying write logs when a concurrent write moved the tree. */
export const PROOF_RETRY_EVENTS: Readonly<Record<ProofRetryOperation, FixedEventSpec>> = pickEvents(
  retrying(namesOf('write')),
  (event) => event.retry,
)

/**
 * The failure event for a classified error.
 *
 * @param operation The operation.
 * @returns The frozen failure event.
 */
export function failureEventFor(operation: SdkOperation): FailureEventSpec {
  return OPERATIONS[operation].failure
}

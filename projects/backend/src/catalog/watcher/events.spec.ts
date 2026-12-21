import { describe, expect, it } from 'vitest'
import type { IndexerTransaction } from './events.ts'
import { collectRoundActivity, isAbortCall } from './events.ts'

const SELECTOR_CREATE = 'e33b9637'
const SELECTOR_PLEDGE = 'a4030bd2'
const SELECTOR_CANCEL = '75eeee52'
const SELECTOR_REFUND = 'c5254a4a'
const SELECTOR_CLAIM = 'f1577726'
const SELECTOR_ABORT = '3441bbdf'
const SELECTOR_DELETE = '24378d3c'
const SELECTOR_VAULT_REFUND = '283adcab'
const SELECTOR_REGISTER = 'a64fe32b'
const VAULT_APP_ID = 900n
const REGISTRY_APP_ID = 901n
const DEPLOYMENT = { vaultAppId: VAULT_APP_ID, registryAppId: REGISTRY_APP_ID }

function selectorArg(hex: string): Uint8Array {
  return Buffer.from(hex, 'hex')
}

function uint64Arg(value: bigint): Uint8Array {
  const bytes = new Uint8Array(8)
  const view = new DataView(bytes.buffer)
  view.setBigUint64(0, value)
  return bytes
}

function appCall(appId: bigint, selector: string, extraArgs: Uint8Array[] = [], onCompletion?: string) {
  const applicationTransaction: NonNullable<IndexerTransaction['applicationTransaction']> = {
    applicationId: appId,
    applicationArgs: [selectorArg(selector), ...extraArgs],
  }
  const resolvedCompletion = onCompletion ?? (selector === SELECTOR_DELETE ? undefined : 'noop')
  if (resolvedCompletion !== undefined) applicationTransaction.onCompletion = resolvedCompletion
  return { applicationTransaction }
}

describe('collectRoundActivity', () => {
  it('classifies every campaign lifecycle call in block order', () => {
    const events = collectRoundActivity(
      [
        { id: 'create', createdApplicationIndex: 42n, ...appCall(0n, SELECTOR_CREATE, [uint64Arg(VAULT_APP_ID)]) },
        { id: 'pledge', ...appCall(42n, SELECTOR_PLEDGE) },
        { id: 'cancel', ...appCall(42n, SELECTOR_CANCEL) },
        { id: 'refund', ...appCall(42n, SELECTOR_REFUND) },
        { id: 'claim', ...appCall(42n, SELECTOR_CLAIM) },
        { id: 'abort', ...appCall(42n, SELECTOR_ABORT) },
        { id: 'delete', ...appCall(42n, SELECTOR_DELETE, [], 'delete') },
        { id: 'vault-refund', ...appCall(VAULT_APP_ID, SELECTOR_VAULT_REFUND, [uint64Arg(42n), uint64Arg(0n)]) },
        { id: 'register', ...appCall(REGISTRY_APP_ID, SELECTOR_REGISTER, [uint64Arg(42n)]) },
      ],
      7n,
      1_234n,
      DEPLOYMENT,
    )

    expect(events).toStrictEqual([
      { appId: 42n, type: 'created', txId: 'create', round: 7n, timestamp: 1_234n },
      { appId: 42n, type: 'pledged', txId: 'pledge', round: 7n, timestamp: 1_234n },
      { appId: 42n, type: 'cancelled', txId: 'cancel', round: 7n, timestamp: 1_234n },
      { appId: 42n, type: 'refunded', txId: 'refund', round: 7n, timestamp: 1_234n },
      { appId: 42n, type: 'claimed', txId: 'claim', round: 7n, timestamp: 1_234n },
      { appId: 42n, type: 'aborted', txId: 'abort', round: 7n, timestamp: 1_234n },
      { appId: 42n, type: 'deleted', txId: 'delete', round: 7n, timestamp: 1_234n },
      { appId: 42n, type: 'refunded', txId: 'vault-refund', round: 7n, timestamp: 1_234n },
      { appId: 42n, type: 'registered', txId: 'register', round: 7n, timestamp: 1_234n },
    ])
  })

  it('synthesizes ids for id-less transactions', () => {
    const events = collectRoundActivity([{ ...appCall(42n, SELECTOR_PLEDGE) }], 7n, 1_234n, DEPLOYMENT)
    expect(events).toStrictEqual([{ appId: 42n, type: 'pledged', txId: 'round-7-0', round: 7n, timestamp: 1_234n }])
  })

  it('ignores unrelated, malformed, unknown, and foreign-vault calls', () => {
    const events = collectRoundActivity(
      [
        { createdApplicationIndex: 1n, ...appCall(0n, 'deadbeef') },
        { createdApplicationIndex: 2n, ...appCall(0n, SELECTOR_CREATE) },
        { createdApplicationIndex: 3n, ...appCall(0n, SELECTOR_CREATE, [uint64Arg(901n)]) },
        { ...appCall(42n, SELECTOR_CREATE) },
        {},
        { applicationTransaction: { applicationId: 42n } },
        { applicationTransaction: { applicationId: 42n, applicationArgs: [new Uint8Array(2)] } },
        { ...appCall(42n, SELECTOR_DELETE) },
        { ...appCall(42n, 'deadbeef') },
        { ...appCall(42n, SELECTOR_ABORT, [], 'clear') },
        { ...appCall(VAULT_APP_ID, SELECTOR_VAULT_REFUND, [new Uint8Array(7)]) },
        { ...appCall(43n, SELECTOR_VAULT_REFUND, [uint64Arg(42n)]) },
        { ...appCall(43n, SELECTOR_REGISTER, [uint64Arg(42n)]) },
        { ...appCall(REGISTRY_APP_ID, SELECTOR_REGISTER, [new Uint8Array(7)]) },
      ],
      7n,
      1_234n,
      DEPLOYMENT,
    )
    expect(events).toStrictEqual([])
  })

  it('detects abort calls targeting one campaign', () => {
    expect(isAbortCall({ ...appCall(42n, SELECTOR_ABORT) }, 42n)).toBe(true)
    expect(isAbortCall({ ...appCall(43n, SELECTOR_ABORT) }, 42n)).toBe(false)
    expect(isAbortCall({ ...appCall(42n, SELECTOR_CLAIM) }, 42n)).toBe(false)
    expect(isAbortCall({ ...appCall(42n, SELECTOR_ABORT, [], 'clear') }, 42n)).toBe(false)
    expect(isAbortCall({}, 42n)).toBe(false)
  })
})

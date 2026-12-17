import { encodeAddress, getApplicationAddress, hexToBytes } from 'algosdk'
import type { Mock } from 'vitest'
import { vi } from 'vitest'
import { u64be } from '../../chain/bytes.js'
import { fakeAlgorand } from '../../test/chain.js'
import { configureTestSdk } from '../../test/sdk.js'
import { clearTreeCache } from '../index.js'

function mock(): Mock {
  return vi.fn<(...args: unknown[]) => unknown>()
}

export const indexerMock = { searchForTransactions: mock(), lookupBlock: mock() }
export const minRoundMock = mock()

export const CAMPAIGN = 42n
export const VAULT_ID = 7n
export const VAULT = getApplicationAddress(VAULT_ID).toString()
export const BACKER_A = encodeAddress(new Uint8Array(32).fill(1))
export const BACKER_B = encodeAddress(new Uint8Array(32).fill(2))

const TXID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

/**
 * A unique base32 transaction id shaped like a confirmed id.
 *
 * @param prefix Leading character to separate fixture groups.
 * @param index Sequence number within the prefix.
 * @returns The fixture transaction id.
 */
export function uniqueTxid(prefix: string, index: number): string {
  return `${prefix.repeat(50)}${TXID_ALPHABET.charAt(Math.floor(index / TXID_ALPHABET.length))}${TXID_ALPHABET.charAt(index % TXID_ALPHABET.length)}`
}

export const SELECTOR = {
  pledge: 'a4030bd2',
  cancel: '75eeee52',
  refund: 'c5254a4a',
  claim: 'f1577726',
  vaultRefund: '283adcab',
  credit: 'deadbeef',
} as const

/** Optional transaction fields for replay fixtures. */
export interface CallOptions {
  /** Target application id; the fixture's default applies when omitted. */
  appId?: bigint
  /** OnCompletion; defaults to NoOp. */
  onCompletion?: string
  /** Atomic group bytes. */
  group?: Uint8Array
}

/**
 * Minimal app-call fixture: only the fields the fetcher reads.
 *
 * @param txid Base32 transaction id.
 * @param sender Sender address.
 * @param round Confirmed round.
 * @param args Application args (selector first).
 * @param options Target app, completion, and group overrides.
 * @returns The fixture transaction.
 */
export function appCall(txid: string, sender: string, round: bigint, args: Uint8Array[], options: CallOptions = {}): unknown {
  return {
    id: txid,
    sender,
    confirmedRound: round,
    group: options.group,
    applicationTransaction: {
      applicationId: options.appId ?? CAMPAIGN,
      onCompletion: options.onCompletion ?? 'noop',
      applicationArgs: args,
    },
  }
}

/**
 * Pledge app call fixture.
 *
 * @param txid Base32 transaction id.
 * @param sender Sender address.
 * @param round Confirmed round.
 * @param options Target app, completion, and group overrides.
 * @returns The fixture transaction.
 */
export function pledgeCall(txid: string, sender: string, round: bigint, options: CallOptions = {}): unknown {
  return appCall(txid, sender, round, [hexToBytes(SELECTOR.pledge), new Uint8Array()], options)
}

/**
 * Spend app call fixture.
 *
 * @param txid Base32 transaction id.
 * @param sender Sender address.
 * @param round Confirmed round.
 * @param selector Spend method selector.
 * @param k Nulled leaf position.
 * @param options Target app, completion, and group overrides.
 * @returns The fixture transaction.
 */
export function spendCall(txid: string, sender: string, round: bigint, selector: string, k: bigint, options: CallOptions = {}): unknown {
  return appCall(txid, sender, round, [hexToBytes(selector), u64be(k)], options)
}

/**
 * Vault refund app call fixture.
 *
 * @param txid Base32 transaction id.
 * @param sender Sender address.
 * @param round Confirmed round.
 * @param appId Refunded campaign app id.
 * @param k Nulled leaf position.
 * @param options Target app, completion, and group overrides.
 * @returns The fixture transaction.
 */
export function vaultRefundCall(txid: string, sender: string, round: bigint, appId: bigint, k: bigint, options: CallOptions = {}): unknown {
  return appCall(txid, sender, round, [hexToBytes(SELECTOR.vaultRefund), u64be(appId), u64be(k)], {
    ...options,
    appId: options.appId ?? VAULT_ID,
  })
}

/**
 * Minimal payment fixture.
 *
 * @param txid Base32 transaction id.
 * @param sender Sender address.
 * @param receiver Receiver address.
 * @param amount Amount in microAlgos.
 * @param group Atomic group bytes.
 * @returns The fixture transaction.
 */
export function payment(txid: string, sender: string, receiver: string, amount: bigint, group?: Uint8Array): unknown {
  return { id: txid, sender, group, paymentTransaction: { amount, receiver } }
}

/**
 * Paginated search mock keyed by application id.
 *
 * @param pagesByApp Result pages per application id.
 * @returns A `searchForTransactions` mock implementation.
 */
export function searchMock(pagesByApp: Map<bigint, unknown[][]>) {
  return () => {
    let appId = 0n
    let token: string | undefined
    const builder = {
      applicationID: (id: number | bigint) => {
        appId = BigInt(id)
        return builder
      },
      minRound: (round: number | bigint) => {
        minRoundMock(round)
        return builder
      },
      limit: () => builder,
      nextToken: (next: string) => {
        token = next
        return builder
      },
      do: () => {
        const pages = pagesByApp.get(appId) ?? [[]]
        const index = token === undefined ? 0 : Number(token)
        const transactions = pages[index] ?? []
        const nextToken = index + 1 < pages.length ? String(index + 1) : undefined
        return Promise.resolve({ transactions, nextToken, currentRound: 0n })
      },
    }
    return builder
  }
}

/**
 * Block lookup mock returning the fixture transactions for each round.
 *
 * @param blocks Transactions per round.
 * @returns A `lookupBlock` mock implementation.
 */
export function blockMock(blocks: Map<bigint, unknown[]>) {
  return (round: number | bigint) => ({
    do: () => Promise.resolve({ transactions: blocks.get(BigInt(round)) ?? [] }),
  })
}

/**
 * Reset mocks and point the SDK at a fake indexer for one test.
 */
export function setupIndexer(): void {
  configureTestSdk({ algorand: fakeAlgorand({ indexer: indexerMock }), registryAppId: CAMPAIGN, vaultAppId: VAULT_ID })
  clearTreeCache()
}

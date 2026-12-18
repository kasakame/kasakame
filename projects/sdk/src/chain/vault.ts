import {
  VAULT_BOX_BYTES,
  VAULT_BOX_PAID_IN_OFFSET,
  VAULT_BOX_PAID_OUT_OFFSET,
  VAULT_BOX_PREFIX,
  VAULT_BOX_SETTLED_AT_OFFSET,
  VAULT_BOX_STATUS_CLAIMED_HEX,
  VAULT_BOX_STATUS_FAILED_HEX,
  VAULT_BOX_STATUS_OFFSET,
  VAULT_BOX_STATUS_OPEN_HEX,
} from '@kasakame/constants'
import { getApplicationAddress } from 'algosdk'
import { LOOKUP_CODES, STATE_CODES } from '../codes.js'
import { classifyError, lookupError, SdkError } from '../errors.js'
import { FETCH_VAULT_BOX, FETCH_VAULT_CONFIG } from '../operations.js'
import { getSdkConfig } from '../runtime/config.js'
import { u64be } from './bytes.js'
import { ClaimsVaultClient } from './clients.js'
import { read, startRead } from './reads.js'

/** Vault box settlement state for refund routing and the window banner. */
export interface VaultBoxView {
  paidIn: bigint
  paidOut: bigint
  /** 1 = Open, 2 = Failed, 3 = Claimed. */
  status: number
  /** Settlement timestamp (seconds, 0 before settlement). */
  settledAt: bigint
}

/** Vault box status byte values, matching `VaultBoxView.status`. */
export const VAULT_BOX_STATUS = {
  open: Number.parseInt(VAULT_BOX_STATUS_OPEN_HEX, 16),
  failed: Number.parseInt(VAULT_BOX_STATUS_FAILED_HEX, 16),
  claimed: Number.parseInt(VAULT_BOX_STATUS_CLAIMED_HEX, 16),
} as const

/**
 * The vault's campaign box reference (key prefix 'c' + 8-byte big-endian app id); inner vault calls require it declared on the outer transaction.
 *
 * @param appId The campaign application id.
 * @returns Box references for the vault app.
 */
export function vaultBoxRef(appId: bigint): { appId: bigint; name: Uint8Array }[] {
  return [{ appId: getSdkConfig().vaultAppId, name: new Uint8Array([VAULT_BOX_PREFIX.charCodeAt(0), ...u64be(appId)]) }]
}

/**
 * The vault app's account address (where pledges go).
 *
 * @returns The vault's app account address.
 */
export function vaultAddress(): string {
  return getApplicationAddress(getSdkConfig().vaultAppId).toString()
}

/**
 * Read and unpack a campaign's vault box (fresh from algod - routing decisions must not use stale indexer state).
 *
 * @param appId Campaign application id.
 * @returns The unpacked box.
 * @throws {SdkError} With `type: 'lookup'` and code `vault-box-missing` when no box exists yet.
 */
export async function fetchVaultBox(appId: bigint): Promise<VaultBoxView> {
  const readLog = startRead(FETCH_VAULT_BOX, { appId })
  const view = await read({ operation: FETCH_VAULT_BOX, appId, skip: LOOKUP_CODES.vaultBoxMissing, source: 'algod' }, async () => {
    const { algorand, vaultAppId } = getSdkConfig()
    const vaultClient = new ClaimsVaultClient({ algorand, appId: vaultAppId })
    const box = await vaultClient.state.box.campaignBox.value(appId)
    if (box === undefined) {
      readLog.skip(LOOKUP_CODES.vaultBoxMissing)
      return
    }
    if (box.length !== VAULT_BOX_BYTES) {
      throw SdkError.fromCode(
        STATE_CODES.invalidBox,
        `vault box for campaign ${appId.toString()} has ${box.length.toString()} bytes, expected ${VAULT_BOX_BYTES.toString()}`,
        { operation: FETCH_VAULT_BOX.name, appId },
      )
    }
    const boxView = new DataView(box.buffer, box.byteOffset, box.byteLength)
    return {
      paidIn: boxView.getBigUint64(VAULT_BOX_PAID_IN_OFFSET),
      paidOut: boxView.getBigUint64(VAULT_BOX_PAID_OUT_OFFSET),
      // The length check above guarantees the status byte exists; the fallback satisfies noUncheckedIndexedAccess.
      /* v8 ignore next */
      status: box[VAULT_BOX_STATUS_OFFSET] ?? 0,
      settledAt: boxView.getBigUint64(VAULT_BOX_SETTLED_AT_OFFSET),
    }
  })
  if (view === undefined) throw lookupError(FETCH_VAULT_BOX, LOOKUP_CODES.vaultBoxMissing, appId)
  readLog.success({
    boxStatus: view.status,
    paidIn: view.paidIn.toString(),
    paidOut: view.paidOut.toString(),
    settledAt: view.settledAt.toString(),
  })
  return view
}

/**
 * Read a campaign's vault box, treating a missing box as undefined.
 *
 * @param appId Campaign application id.
 * @returns The unpacked box, or undefined when it does not exist yet.
 */
export async function fetchVaultBoxOrUndefined(appId: bigint): Promise<VaultBoxView | undefined> {
  try {
    return await fetchVaultBox(appId)
  } catch (error) {
    if (error instanceof SdkError && error.code === LOOKUP_CODES.vaultBoxMissing) return undefined
    throw error
  }
}

/**
 * The vault's configured values: the Registry it belongs to, the refund window (seconds), and the sweep target address.
 *
 * @returns The Registry app id, window, and sweep target.
 */
export function fetchVaultConfig(): Promise<{ registryAppId: bigint; window: bigint; sweepTarget: string }> {
  const readLog = startRead(FETCH_VAULT_CONFIG)
  return read({ operation: FETCH_VAULT_CONFIG, source: 'algod' }, async () => {
    const { algorand, vaultAppId } = getSdkConfig()
    const vaultClient = new ClaimsVaultClient({ algorand, appId: vaultAppId })
    let state: Awaited<ReturnType<typeof vaultClient.state.global.getAll>>
    try {
      // One getAll read: registry, window, and sweep target travel together.
      state = await vaultClient.state.global.getAll()
    } catch (error) {
      throw classifyError(error, { operation: FETCH_VAULT_CONFIG.name, appId: vaultAppId })
    }
    const { registry: registryAppId, refundWindow: window, sweepTarget } = state
    if (registryAppId === undefined) {
      throw SdkError.fromCode(STATE_CODES.missingRegistry, `vault ${vaultAppId.toString()} is missing registry`, {
        operation: FETCH_VAULT_CONFIG.name,
        appId: vaultAppId,
      })
    }
    if (window === undefined) {
      throw SdkError.fromCode(STATE_CODES.missingRefundWindow, `vault ${vaultAppId.toString()} is missing refundWindow`, {
        operation: FETCH_VAULT_CONFIG.name,
        appId: vaultAppId,
      })
    }
    if (sweepTarget === undefined) {
      throw SdkError.fromCode(STATE_CODES.missingSweepTarget, `vault ${vaultAppId.toString()} is missing sweepTarget`, {
        operation: FETCH_VAULT_CONFIG.name,
        appId: vaultAppId,
      })
    }
    readLog.success({
      registryAppId: registryAppId.toString(),
      window: window.toString(),
      sweepTarget,
    })
    return { registryAppId, window, sweepTarget }
  })
}

/**
 * The refund window's end timestamp (settlement plus the configured window); afterwards `finalize` can sweep whatever is unclaimed (see docs/claim-tree-protocol.md).
 *
 * @param settledAt Settlement timestamp (seconds) from the vault box (`VaultBoxView.settledAt`).
 * @param window Refund window (seconds) from `fetchVaultConfig`.
 * @returns The window end as a UNIX timestamp (seconds).
 */
export function refundWindowEndsAt(settledAt: bigint, window: bigint): bigint {
  return settledAt + window
}

import { appIdBytes } from './bytes.js'

// Vault campaign-box layout: paidIn, paidOut, root, n, status, settledAt.
const VAULT_BOX_BYTES = 65
const VAULT_BOX_PAID_IN_OFFSET = 0
const VAULT_BOX_PAID_OUT_OFFSET = 8
const VAULT_BOX_ROOT_OFFSET = 16
const VAULT_BOX_N_OFFSET = 48
const VAULT_BOX_STATUS_OFFSET = 56
const VAULT_BOX_SETTLED_AT_OFFSET = 57

/**
 * Build the vault's campaign-box reference.
 *
 * @param vaultId The vault app id.
 * @param appId The campaign app id.
 * @returns The vault's campaign-box reference.
 */
export function vaultBoxRef(vaultId: bigint, appId: bigint): { appId: bigint; name: Uint8Array } {
  return { appId: vaultId, name: new Uint8Array(Buffer.concat([Buffer.from('c'), appIdBytes(appId)])) }
}

/**
 * Build the Registry's registration-box reference.
 *
 * @param registryId The Registry app id.
 * @param appId The campaign app id.
 * @returns The registration-box reference.
 */
export function registrationBoxRef(registryId: bigint, appId: bigint): { appId: bigint; name: Uint8Array } {
  return { appId: registryId, name: new Uint8Array(Buffer.concat([Buffer.from('r'), appIdBytes(appId)])) }
}

/** The vault's per-campaign box. */
export interface CampaignBox {
  paidIn: bigint
  paidOut: bigint
  root: string
  n: bigint
  status: number
  settledAt: bigint
}

/**
 * Decode the vault's 65-byte campaign box.
 *
 * @param raw The box value.
 * @returns The decoded campaign box.
 */
export function decodeCampaignBox(raw: Uint8Array): CampaignBox {
  if (raw.length !== VAULT_BOX_BYTES)
    throw new Error(`campaign box has ${raw.length.toString()} bytes, expected ${VAULT_BOX_BYTES.toString()}`)
  const bytes = Buffer.from(raw)
  return {
    paidIn: bytes.subarray(VAULT_BOX_PAID_IN_OFFSET, VAULT_BOX_PAID_OUT_OFFSET).readBigUInt64BE(),
    paidOut: bytes.subarray(VAULT_BOX_PAID_OUT_OFFSET, VAULT_BOX_ROOT_OFFSET).readBigUInt64BE(),
    root: bytes.subarray(VAULT_BOX_ROOT_OFFSET, VAULT_BOX_N_OFFSET).toString('hex'),
    n: bytes.subarray(VAULT_BOX_N_OFFSET, VAULT_BOX_STATUS_OFFSET).readBigUInt64BE(),
    status: bytes.readUInt8(VAULT_BOX_STATUS_OFFSET),
    settledAt: bytes.subarray(VAULT_BOX_SETTLED_AT_OFFSET, VAULT_BOX_BYTES).readBigUInt64BE(),
  }
}

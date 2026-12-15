import type { AppClient } from '@algorandfoundation/algokit-utils/types/app-client'
import type { CampaignBox } from '@kasakame/utils/testing'
import { decodeCampaignBox } from '@kasakame/utils/testing'

/**
 * Narrow an app-state value to bytes.
 *
 * @param value The state value.
 * @returns The bytes.
 */
export function asBytes(value: unknown): Uint8Array {
  if (!(value instanceof Uint8Array)) throw new Error('expected bytes from app state')
  return value
}

/**
 * Narrow an app-state value to uint64.
 *
 * @param value The state value.
 * @returns The bigint.
 */
export function asBigInt(value: unknown): bigint {
  if (typeof value !== 'bigint') throw new Error('expected uint64 from app state')
  return value
}

/**
 * Read the vault's campaign box.
 *
 * @param vaultClient The vault client.
 * @param appId The campaign app id.
 * @returns The decoded box.
 */
export async function campaignBox(vaultClient: AppClient, appId: bigint): Promise<CampaignBox> {
  return decodeCampaignBox(asBytes(await vaultClient.state.box.getMapValue('campaignBox', appId)))
}

/**
 * Whether the vault's campaign box exists.
 *
 * @param vaultClient The vault client.
 * @param appId The campaign app id.
 * @returns True when the box is present.
 */
export async function campaignBoxExists(vaultClient: AppClient, appId: bigint): Promise<boolean> {
  try {
    await vaultClient.state.box.getMapValue('campaignBox', appId)
    return true
  } catch {
    return false
  }
}

/** The campaign globals the tests assert against the oracle. */
export interface CampaignState {
  n: bigint
  root: string
  raised: bigint
  status: bigint
}

/**
 * Read the live campaign globals.
 *
 * @param appClient The campaign client.
 * @returns The live campaign globals.
 */
export async function campaignState(appClient: AppClient): Promise<CampaignState> {
  const n = asBigInt(await appClient.state.global.getValue('n'))
  const raised = asBigInt(await appClient.state.global.getValue('raised'))
  const status = asBigInt(await appClient.state.global.getValue('status'))
  const root = asBytes(await appClient.state.global.getValue('root'))
  return { n, root: Buffer.from(root).toString('hex'), raised, status }
}

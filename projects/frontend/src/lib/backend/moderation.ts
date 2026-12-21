import { MAX_UINT64 } from '@kasakame/constants'
import { isRecord } from '../../utils/isRecord'
import { backendFetch, backendUrl, HTTP_OK, readJson } from './client'

const MODERATION_TIMEOUT_MS = 5_000
const DECIMAL_ID = /^[1-9]\d*$/u

/** Moderation hide lists read by browse: blocked creator addresses and individually hidden campaign ids. */
export interface ModerationLists {
  readonly blockedCreators: ReadonlySet<string>
  readonly hiddenCampaignIds: ReadonlySet<bigint>
}

function parseHiddenCampaignIds(values: readonly unknown[]): ReadonlySet<bigint> {
  const ids = new Set<bigint>()
  for (const value of values) {
    if (typeof value !== 'string' || !DECIMAL_ID.test(value)) continue
    const id = BigInt(value)
    if (id <= MAX_UINT64) ids.add(id)
  }
  return ids
}

/**
 * Creator addresses and campaign app ids hidden by backend moderation; browse hides live campaigns from either list while the on-chain Registry stays permissionless.
 *
 * @returns The blocked addresses and hidden campaign ids, or undefined when the backend is unconfigured, slow, or unreachable.
 */
export async function fetchModeration(): Promise<ModerationLists | undefined> {
  const base = backendUrl()
  if (base === '') return undefined
  try {
    const response = await backendFetch(`${base}/moderation/blocked-addresses`, {
      signal: AbortSignal.timeout(MODERATION_TIMEOUT_MS),
    })
    if (response.status !== HTTP_OK) return undefined
    const json = await readJson(response)
    if (!isRecord(json) || !Array.isArray(json.addresses) || !Array.isArray(json.campaign_ids)) return undefined
    return {
      blockedCreators: new Set(json.addresses.filter((address): address is string => typeof address === 'string')),
      hiddenCampaignIds: parseHiddenCampaignIds(json.campaign_ids),
    }
  } catch {
    return undefined
  }
}

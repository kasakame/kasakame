import { isRecord } from '../../utils/isRecord'
import { backendFetch, backendUrl, HTTP_OK, readJson } from './client'

const MODERATION_TIMEOUT_MS = 5_000

/**
 * Creator addresses blocked by a takedown; browse hides their live campaigns while the on-chain Registry stays permissionless.
 *
 * @returns The blocked addresses, or undefined when the backend is unconfigured, slow, or unreachable.
 */
export async function fetchBlockedCreators(): Promise<ReadonlySet<string> | undefined> {
  const base = backendUrl()
  if (base === '') return undefined
  try {
    const response = await backendFetch(`${base}/moderation/blocked-addresses`, {
      signal: AbortSignal.timeout(MODERATION_TIMEOUT_MS),
    })
    if (response.status !== HTTP_OK) return undefined
    const json = await readJson(response)
    if (!isRecord(json) || !Array.isArray(json.addresses)) return undefined
    return new Set(json.addresses.filter((address): address is string => typeof address === 'string'))
  } catch {
    return undefined
  }
}

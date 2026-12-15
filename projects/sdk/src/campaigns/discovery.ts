import { REGISTRY_BOX_PREFIX, VAULT_BOX_PREFIX } from '@kasakame/constants'
import { RegistryClient } from '../chain/clients.js'
import { eachPage } from '../chain/pages.js'
import { read, startRead } from '../chain/reads.js'
import { LOOKUP_CODES } from '../codes.js'
import { classifyError, isMissingBoxFailure } from '../errors.js'
import { EVENTS } from '../events.js'
import { FETCH_CAMPAIGN_IDS, FETCH_REGISTERED_CAMPAIGN_IDS, IS_REGISTERED } from '../operations.js'
import { getSdkConfig } from '../runtime/config.js'
import { logEvent } from '../runtime/log.js'
import { decodeBoxAppId } from './decode.js'

// Box name prefixes: a single byte plus an 8-byte big-endian campaign app id.
const REGISTRATION_BOX_PREFIX_BYTE = REGISTRY_BOX_PREFIX.charCodeAt(0)
const VAULT_BOX_PREFIX_BYTE = VAULT_BOX_PREFIX.charCodeAt(0)
const INDEXER_PAGE_LIMIT = 1000

/** Registered ids collected up to a scan bound. */
export interface RegisteredIdScan {
  /** Registered ids in box order. */
  ids: bigint[]
  /** True when the scan reached the last registration. */
  complete: boolean
}

/**
 * Fetch every app id registered with the Registry (paginated box search), decoded from the registration box names.
 *
 * @param registryId The Registry application id.
 * @returns The set of registered campaign app ids.
 */
export function fetchRegisteredCampaignIds(registryId: bigint): Promise<Set<bigint>> {
  return read(
    { operation: FETCH_REGISTERED_CAMPAIGN_IDS, appId: registryId },
    async () => (await loadRegisteredCampaignIds(registryId)).ids,
  )
}

/**
 * Fetch registered campaign ids up to a bound, so one browse page never walks the whole Registry.
 *
 * @param registryId The Registry application id.
 * @param maxIds Maximum ids to collect.
 * @returns The ids in box order and whether the scan reached the last registration.
 */
export function fetchRegisteredCampaignIdsUpTo(registryId: bigint, maxIds: number): Promise<RegisteredIdScan> {
  return read({ operation: FETCH_REGISTERED_CAMPAIGN_IDS, appId: registryId }, async () => {
    const scan = await loadRegisteredCampaignIds(registryId, maxIds)
    return { ids: [...scan.ids], complete: scan.complete }
  })
}

/** One app-box scan: decoded ids, the counters both callers log, and whether the scan reached the last box. */
interface BoxScan {
  ids: Set<bigint>
  pages: number
  boxes: number
  decoded: number
  complete: boolean
}

/**
 * Scan application boxes, decoding ids with a one-byte prefix, and stop after `maxIds` ids.
 *
 * @param appId Application id to scan.
 * @param prefixByte Box-name prefix byte.
 * @param maxIds Maximum ids to collect; defaults to every box.
 * @returns Decoded ids, scan counters, and whether the scan reached the last box.
 */
async function scanBoxIds(appId: bigint, prefixByte: number, maxIds = Number.POSITIVE_INFINITY): Promise<BoxScan> {
  const { indexer } = getSdkConfig().algorand.client
  const scan: BoxScan = { ids: new Set<bigint>(), pages: 0, boxes: 0, decoded: 0, complete: true }
  const bounds = { pageHasMore: false, moreIds: false }
  const { stopped } = await eachPage(
    async (nextToken) => {
      let query = indexer.searchForApplicationBoxes(appId).limit(INDEXER_PAGE_LIMIT)
      if (nextToken !== undefined) query = query.nextToken(nextToken)
      const { boxes, nextToken: token } = await query.do()
      scan.pages += 1
      bounds.pageHasMore = Boolean(token)
      return { items: boxes, nextToken: token }
    },
    (boxes) => {
      scan.boxes += boxes.length
      for (const box of boxes) {
        const id = decodeBoxAppId(box.name, prefixByte)
        if (id === undefined) continue
        if (scan.ids.size >= maxIds) {
          bounds.moreIds = true
          continue
        }
        scan.ids.add(id)
        scan.decoded += 1
      }
      return scan.ids.size < maxIds
    },
  )
  scan.complete = !stopped || (!bounds.moreIds && !bounds.pageHasMore)
  return scan
}

async function loadRegisteredCampaignIds(registryId: bigint, maxIds = Number.POSITIVE_INFINITY): Promise<BoxScan> {
  const readLog = startRead(FETCH_REGISTERED_CAMPAIGN_IDS)
  const scan = await scanBoxIds(registryId, REGISTRATION_BOX_PREFIX_BYTE, maxIds)
  readLog.success({
    registryAppId: registryId.toString(),
    pages: scan.pages,
    boxes: scan.boxes,
    decoded: scan.decoded,
  })
  return scan
}

/**
 * Whether a campaign is registered - the check `ClaimsVault.credit` runs on a campaign's first pledge; gate pledge actions on it.
 *
 * @param appId Campaign application id.
 * @returns True when the Registry's registration box exists for the app; false when it does not, or when no Registry is configured.
 */
export async function isRegistered(appId: bigint): Promise<boolean> {
  const { algorand, registryAppId } = getSdkConfig()
  const readLog = startRead(IS_REGISTERED, { appId })
  if (registryAppId <= 0n) {
    readLog.success({ registered: false })
    return false
  }
  const registryClient = new RegistryClient({ algorand, appId: registryAppId })
  // A deleted campaign has no registration box; algod reports that as a 404. Treat both shapes as the single skip log below.
  const registrant = await read({ operation: IS_REGISTERED, appId, source: 'algod' }, async () => {
    try {
      return await registryClient.state.box.registered.value(appId)
    } catch (error) {
      if (isMissingBoxFailure(classifyError(error, { operation: IS_REGISTERED.name, appId }))) return
      throw error
    }
  })
  if (registrant === undefined) {
    readLog.skip(LOOKUP_CODES.vaultBoxMissing)
    return false
  }
  readLog.success({ registered: true })
  return true
}

/**
 * Fetch every campaign that has a vault box (live until the campaign settles and `notifyDelete` or `finalize` releases it), so deleted-but-unfinalized campaigns surface too.
 *
 * @param vaultId The ClaimsVault application id.
 * @returns Campaign app ids with a vault box.
 */
async function fetchVaultCampaignIds(vaultId: bigint): Promise<Set<bigint>> {
  const started = Date.now()
  const scan = await scanBoxIds(vaultId, VAULT_BOX_PREFIX_BYTE)
  logEvent(EVENTS.vaultScan, {
    vaultAppId: vaultId.toString(),
    pages: scan.pages,
    boxes: scan.boxes,
    decoded: scan.decoded,
    durationMs: Date.now() - started,
  })
  return scan.ids
}

/**
 * Fetch campaign app ids worth browsing: registered campaigns plus every campaign with a vault box (pledged, including deleted-but-unfinalized).
 *
 * @param options Enumeration control.
 * @param options.includeRegistry When false, skip the Registry box scan and return only vault-box ids.
 * @param options.deletedOnly When true, return only vault-box ids with no registration box (deleted campaigns).
 * @returns The campaign app ids.
 */
export async function fetchCampaignIds(options: { includeRegistry?: boolean; deletedOnly?: boolean } = {}): Promise<Set<bigint>> {
  const { includeRegistry = true, deletedOnly = false } = options
  const readLog = startRead(FETCH_CAMPAIGN_IDS)
  const ids = await read({ operation: FETCH_CAMPAIGN_IDS }, async () => {
    const { registryAppId, vaultAppId } = getSdkConfig()
    const registered = includeRegistry && registryAppId > 0n ? (await loadRegisteredCampaignIds(registryAppId)).ids : new Set<bigint>()
    const vaulted = await fetchVaultCampaignIds(vaultAppId)
    // Deleted campaigns are unregistered, so the vault ids without a registration box are the deleted set.
    if (deletedOnly) {
      for (const id of registered) vaulted.delete(id)
      return vaulted
    }
    for (const id of vaulted) registered.add(id)
    return registered
  })
  readLog.success({ count: ids.size })
  return ids
}

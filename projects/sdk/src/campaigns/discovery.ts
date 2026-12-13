import { REGISTRY_BOX_PREFIX, VAULT_BOX_PREFIX } from '@kasakame/constants'
import { RegistryClient } from '../chain/clients.js'
import { eachPage } from '../chain/pages.js'
import { read, startRead } from '../chain/reads.js'
import { LOOKUP_CODES } from '../codes.js'
import { EVENTS } from '../events.js'
import { FETCH_CAMPAIGN_IDS, FETCH_REGISTERED_CAMPAIGN_IDS, IS_REGISTERED } from '../operations.js'
import { getSdkConfig } from '../runtime/config.js'
import { logEvent } from '../runtime/log.js'
import { decodeBoxAppId } from './decode.js'

// Box name prefixes: a single byte plus an 8-byte big-endian campaign app id.
const REGISTRATION_BOX_PREFIX_BYTE = REGISTRY_BOX_PREFIX.charCodeAt(0)
const VAULT_BOX_PREFIX_BYTE = VAULT_BOX_PREFIX.charCodeAt(0)
const INDEXER_PAGE_LIMIT = 1000

/**
 * Fetch every app id registered with the Registry (paginated box search), decoded from the registration box names.
 *
 * @param registryId The Registry application id.
 * @returns The set of registered campaign app ids.
 */
export function fetchRegisteredCampaignIds(registryId: bigint): Promise<Set<bigint>> {
  return read({ operation: FETCH_REGISTERED_CAMPAIGN_IDS, appId: registryId }, () => loadRegisteredCampaignIds(registryId))
}

async function loadRegisteredCampaignIds(registryId: bigint): Promise<Set<bigint>> {
  const { indexer } = getSdkConfig().algorand.client
  const readLog = startRead(FETCH_REGISTERED_CAMPAIGN_IDS)
  const registered = new Set<bigint>()
  let pages = 0
  let boxesRead = 0
  let decoded = 0
  await eachPage(
    async (nextToken) => {
      let query = indexer.searchForApplicationBoxes(registryId).limit(INDEXER_PAGE_LIMIT)
      if (nextToken !== undefined) query = query.nextToken(nextToken)
      const { boxes, nextToken: token } = await query.do()
      pages += 1
      return { items: boxes, nextToken: token }
    },
    (boxes) => {
      boxesRead += boxes.length
      for (const box of boxes) {
        // Box name: 'r' (1 byte) + the campaign app id (8 bytes, big-endian).
        const id = decodeBoxAppId(box.name, REGISTRATION_BOX_PREFIX_BYTE)
        if (id !== undefined) {
          registered.add(id)
          decoded += 1
        }
      }
    },
  )
  readLog.success({
    registryAppId: registryId.toString(),
    pages,
    boxes: boxesRead,
    decoded,
  })
  return registered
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
  // A deleted campaign has no registration box; algod reports that as 404 rather than an empty value.
  const registrant = await read({ operation: IS_REGISTERED, appId, skip: LOOKUP_CODES.vaultBoxMissing }, () =>
    registryClient.state.box.registered.value(appId),
  )
  const registered = registrant !== undefined
  readLog.success({ registered })
  return registered
}

/**
 * Fetch every campaign that has a vault box (live until the campaign settles and `notifyDelete` or `finalize` releases it), so deleted-but-unfinalized campaigns surface too.
 *
 * @param vaultId The ClaimsVault application id.
 * @returns Campaign app ids with a vault box.
 */
async function fetchVaultCampaignIds(vaultId: bigint): Promise<Set<bigint>> {
  const { indexer } = getSdkConfig().algorand.client
  const started = Date.now()
  const vaulted = new Set<bigint>()
  let pages = 0
  let boxesRead = 0
  let decoded = 0
  await eachPage(
    async (nextToken) => {
      let query = indexer.searchForApplicationBoxes(vaultId).limit(INDEXER_PAGE_LIMIT)
      if (nextToken !== undefined) query = query.nextToken(nextToken)
      const { boxes, nextToken: token } = await query.do()
      pages += 1
      return { items: boxes, nextToken: token }
    },
    (boxes) => {
      boxesRead += boxes.length
      for (const box of boxes) {
        // Box name: 'c' (1 byte) + the campaign app id (8 bytes, big-endian).
        const id = decodeBoxAppId(box.name, VAULT_BOX_PREFIX_BYTE)
        if (id !== undefined) {
          vaulted.add(id)
          decoded += 1
        }
      }
    },
  )
  logEvent(EVENTS.vaultScan, {
    vaultAppId: vaultId.toString(),
    pages,
    boxes: boxesRead,
    decoded,
    durationMs: Date.now() - started,
  })
  return vaulted
}

/**
 * Fetch every campaign app id worth browsing: registered with the Registry plus every campaign with a vault box (pledged, including deleted-but-unfinalized); the union dedupes.
 *
 * @returns The campaign app ids.
 */
export async function fetchCampaignIds(): Promise<Set<bigint>> {
  const readLog = startRead(FETCH_CAMPAIGN_IDS)
  const ids = await read({ operation: FETCH_CAMPAIGN_IDS }, async () => {
    const { registryAppId, vaultAppId } = getSdkConfig()
    const registered = registryAppId > 0n ? await loadRegisteredCampaignIds(registryAppId) : new Set<bigint>()
    const vaulted = await fetchVaultCampaignIds(vaultAppId)
    for (const id of vaulted) registered.add(id)
    return registered
  })
  readLog.success({ count: ids.size })
  return ids
}

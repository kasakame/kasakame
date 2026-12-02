import { REGISTRY_BOX_PREFIX, VAULT_BOX_PREFIX } from '@kasakame/constants'
import { getSdkConfig } from '../runtime/config.js'
import { sdkLogger } from '../runtime/log.js'
import { RegistryClient } from '../transactions/clients.js'
import { logReadSkipped, readWithClassification } from '../transactions/read.js'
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
  return readWithClassification({ operation: 'fetchRegisteredCampaignIds', appId: registryId }, () => loadRegisteredCampaignIds(registryId))
}

async function loadRegisteredCampaignIds(registryId: bigint): Promise<Set<bigint>> {
  const { indexer } = getSdkConfig().algorand.client
  const started = Date.now()
  const registered = new Set<bigint>()
  let pages = 0
  let boxesRead = 0
  let decoded = 0
  let nextToken: string | undefined
  do {
    let query = indexer.searchForApplicationBoxes(registryId).limit(INDEXER_PAGE_LIMIT)
    if (nextToken !== undefined) query = query.nextToken(nextToken)
    const { boxes, nextToken: token } = await query.do()
    pages += 1
    boxesRead += boxes.length
    for (const box of boxes) {
      // Box name: 'r' (1 byte) + the campaign app id (8 bytes, big-endian).
      const id = decodeBoxAppId(box.name, REGISTRATION_BOX_PREFIX_BYTE)
      if (id !== undefined) {
        registered.add(id)
        decoded += 1
      }
    }
    nextToken = token
  } while (nextToken !== undefined)
  sdkLogger().debug('registry.scan', {
    registryAppId: registryId.toString(),
    pages,
    boxes: boxesRead,
    decoded,
    durationMs: Date.now() - started,
  })
  return registered
}

/**
 * Whether a campaign is registered - the check `ClaimsVault.credit` runs on a campaign's first pledge; gate pledge actions on it.
 *
 * @param appId Campaign application id.
 * @returns True when the Registry's registration box exists for the app; false when it does not, or when no Registry is
 *   configured (nothing can be registered then).
 */
export async function isRegistered(appId: bigint): Promise<boolean> {
  const { algorand, registryAppId } = getSdkConfig()
  if (registryAppId <= 0n) {
    sdkLogger().debug('registry.is-registered', { appId: appId.toString(), registered: false })
    return false
  }
  const registryClient = new RegistryClient({ algorand, appId: registryAppId })
  // A deleted campaign has no registration box; algod reports that as 404 rather than an empty value.
  const result = await readWithClassification({ operation: 'isRegistered', appId, skip: 'missing-box' }, async () => {
    const value = await registryClient.state.box.registered.value(appId)
    if (value === undefined) {
      logReadSkipped('isRegistered', 'missing-box', appId)
      return false
    }
    return true
  })
  const registered = result ?? false
  sdkLogger().debug('registry.is-registered', { appId: appId.toString(), registered })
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
  let nextToken: string | undefined
  do {
    let query = indexer.searchForApplicationBoxes(vaultId).limit(INDEXER_PAGE_LIMIT)
    if (nextToken !== undefined) query = query.nextToken(nextToken)
    const { boxes, nextToken: token } = await query.do()
    pages += 1
    boxesRead += boxes.length
    for (const box of boxes) {
      // Box name: 'c' (1 byte) + the campaign app id (8 bytes, big-endian).
      const id = decodeBoxAppId(box.name, VAULT_BOX_PREFIX_BYTE)
      if (id !== undefined) {
        vaulted.add(id)
        decoded += 1
      }
    }
    nextToken = token
  } while (nextToken !== undefined)
  sdkLogger().debug('vault.scan', {
    vaultAppId: vaultId.toString(),
    pages,
    boxes: boxesRead,
    decoded,
    durationMs: Date.now() - started,
  })
  return vaulted
}

/**
 * Enumerate every campaign app id worth browsing: registered with the Registry plus every campaign with a vault box (pledged, including deleted-but-unfinalized); the union dedupes.
 *
 * @returns The campaign app ids.
 */
export function enumerateCampaigns(): Promise<Set<bigint>> {
  return readWithClassification({ operation: 'enumerateCampaigns' }, async () => {
    const { registryAppId, vaultAppId } = getSdkConfig()
    const registered = registryAppId > 0n ? await loadRegisteredCampaignIds(registryAppId) : new Set<bigint>()
    const vaulted = await fetchVaultCampaignIds(vaultAppId)
    for (const id of vaulted) registered.add(id)
    return registered
  })
}

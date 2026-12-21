import { cidFromIpfsUri, ipfsUriFromCid } from '../../cid.ts'
import { HTTP_FORBIDDEN, HTTP_INTERNAL_SERVER_ERROR, HTTP_TOO_MANY_REQUESTS } from '../../http.ts'
import { isRecord } from '../../record.ts'
import { isMultilineText, isSingleLineText, MAX_METADATA_CATEGORY, MAX_METADATA_DESCRIPTION } from '../../schemas.ts'

const METADATA_TIMEOUT_MS = 10_000
const MAX_METADATA_BYTES = 262_144
const HTTP_REQUEST_TIMEOUT = 408

/** Validated catalog metadata cached from an IPFS metadata blob. */
interface CachedMetadata {
  description: string | null
  category: string | null
  image: string | null
}

/** Result of loading one campaign's metadata from IPFS. */
type MetadataFetchResult = { status: 'ok'; metadata: CachedMetadata } | { status: 'invalid' } | { status: 'unavailable' }

/** One IPFS CID referenced by a catalog campaign row. */
interface CampaignCid {
  cid: string
  kind: 'metadata' | 'image'
}

function optionalText(value: unknown, maxLength: number, isValid: (candidate: string) => boolean): string | null {
  return typeof value === 'string' && value.trim() !== '' && value.length <= maxLength && isValid(value) ? value : null
}

/**
 * Extract and validate the cached description, category, and image from a parsed metadata blob.
 *
 * @param json Parsed metadata JSON.
 * @returns The validated cached fields, with invalid fields set to null.
 */
function parseCachedMetadata(json: unknown): CachedMetadata {
  if (!isRecord(json)) return { description: null, category: null, image: null }
  const imageCid = typeof json.image === 'string' ? cidFromIpfsUri(json.image) : undefined
  return {
    description: optionalText(json.description, MAX_METADATA_DESCRIPTION, isMultilineText),
    category: optionalText(json.category, MAX_METADATA_CATEGORY, isSingleLineText),
    image: imageCid === undefined ? null : ipfsUriFromCid(imageCid),
  }
}

/**
 * Read and parse a JSON response body without buffering more than the metadata size cap.
 *
 * @param response Fetch response.
 * @returns The parsed JSON, or undefined when missing, oversized, or malformed.
 */
async function readJsonCapped(response: Response): Promise<unknown> {
  const declared = Number(response.headers.get('content-length'))
  if (declared > MAX_METADATA_BYTES) {
    await response.body?.cancel()
    return undefined
  }
  if (response.body === null) return undefined
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > MAX_METADATA_BYTES) {
      await reader.cancel()
      return undefined
    }
    chunks.push(value)
  }
  try {
    return JSON.parse(new TextDecoder().decode(Buffer.concat(chunks))) as unknown
  } catch {
    return undefined
  }
}

/**
 * Fetch and validate a campaign's `ipfs://` metadata blob through the configured gateway.
 *
 * @param uri On-chain metadata URI.
 * @param gateway Normalized IPFS gateway root ending in a slash.
 * @param signal Optional abort signal for shutdown.
 * @returns Validated metadata, or an invalid/unavailable status.
 */
async function fetchCampaignMetadata(uri: string, gateway: string, signal?: AbortSignal): Promise<MetadataFetchResult> {
  const cid = cidFromIpfsUri(uri)
  if (cid === undefined) return { status: 'invalid' }
  const timeout = AbortSignal.timeout(METADATA_TIMEOUT_MS)
  const requestSignal = signal === undefined ? timeout : AbortSignal.any([timeout, signal])
  let response: Response
  try {
    response = await fetch(`${gateway}${cid}`, {
      referrerPolicy: 'no-referrer',
      signal: requestSignal,
    })
  } catch {
    return { status: 'unavailable' }
  }
  if (!response.ok) {
    await response.body?.cancel()
    const transient =
      response.status === HTTP_FORBIDDEN ||
      response.status === HTTP_REQUEST_TIMEOUT ||
      response.status === HTTP_TOO_MANY_REQUESTS ||
      response.status >= HTTP_INTERNAL_SERVER_ERROR
    return transient ? { status: 'unavailable' } : { status: 'invalid' }
  }
  let json: unknown
  try {
    json = await readJsonCapped(response)
  } catch {
    return { status: 'unavailable' }
  }
  return json === undefined ? { status: 'invalid' } : { status: 'ok', metadata: parseCachedMetadata(json) }
}

/**
 * List the metadata and cover CIDs referenced by one campaign row.
 *
 * @param metadataUri On-chain metadata URI.
 * @param image Cached cover image URI.
 * @returns Referenced CIDs with their kind.
 */
function campaignCids(metadataUri: string, image: string | null): CampaignCid[] {
  const cids: CampaignCid[] = []
  const metadataCid = cidFromIpfsUri(metadataUri)
  if (metadataCid !== undefined) cids.push({ cid: metadataCid, kind: 'metadata' })
  const imageCid = image === null ? undefined : cidFromIpfsUri(image)
  if (imageCid !== undefined) cids.push({ cid: imageCid, kind: 'image' })
  return cids
}

export { campaignCids, fetchCampaignMetadata, parseCachedMetadata }
export type { CachedMetadata, CampaignCid, MetadataFetchResult }

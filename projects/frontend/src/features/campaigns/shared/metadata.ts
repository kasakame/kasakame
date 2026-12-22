import { logDebug } from '../../../lib/log'
import { appEnv } from '../../../utils/env'
import { isRecord } from '../../../utils/isRecord'

/**
 * Off-chain campaign metadata (ARC-3-style JSON) pointed to by the 128-byte on-chain `metadataUri`; every field is optional and `image` must be an `ipfs://` URI.
 */

// Pinata dedicated gateway by default: public gateway.pinata.cloud misses our pins and ipfs.io shut down in September 2026.
const DEFAULT_IPFS_GATEWAY = 'https://green-cooperative-koi-991.mypinata.cloud/ipfs/'
const METADATA_TIMEOUT_MS = 10_000
const MAX_METADATA_BYTES = 262_144

/**
 * Normalize a configured gateway to one trailing slash.
 *
 * @param value The configured gateway.
 * @returns The gateway, or undefined when unset.
 */
function normalizeGateway(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  if (trimmed === undefined || trimmed === '') return undefined
  return `${trimmed.replace(/\/+$/u, '')}/`
}

function ipfsGateway(): string {
  return normalizeGateway(appEnv().VITE_IPFS_GATEWAY) ?? DEFAULT_IPFS_GATEWAY
}

export interface CampaignMetadata {
  name?: string | undefined
  description?: string | undefined
  image?: string | undefined
  category?: string | undefined
}

export const CATEGORIES = ['Art', 'Music', 'Film', 'Games', 'Books', 'Tech'] as const

const IPFS_PREFIX = 'ipfs://'
const HTTPS_PROTOCOL = 'https:'

function isIpfsUri(uri: string): boolean {
  return uri.trim().startsWith(IPFS_PREFIX)
}

function isSafeIpfsPath(rest: string): boolean {
  if (rest === '') return false
  let decoded: string
  try {
    decoded = decodeURIComponent(rest)
  } catch {
    return false
  }
  return !decoded.includes('..') && !decoded.includes('\\') && !decoded.includes('?') && !decoded.includes('#')
}

/**
 * Map a safe `ipfs://` URI onto the gateway, pass `https://` URLs through, and reject every other scheme or unsafe path.
 *
 * @param uri The URI to resolve.
 * @returns Gateway URL for `ipfs://` URIs, the trimmed `https://` URL, or null.
 */
export function resolveIpfsUri(uri: string): string | null {
  const trimmed = uri.trim()
  if (isIpfsUri(trimmed)) {
    const rest = trimmed.slice(IPFS_PREFIX.length)
    if (!isSafeIpfsPath(rest)) return null
    return `${ipfsGateway()}${rest}`
  }
  try {
    return new URL(trimmed).protocol === HTTPS_PROTOCOL ? trimmed : null
  } catch {
    return null
  }
}

function asOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

/**
 * Pick the known string fields out of a parsed JSON blob; null when empty.
 *
 * @param json The parsed JSON value.
 * @returns The metadata, or null for non-objects and empty blobs.
 */
export function parseCampaignMetadata(json: unknown): CampaignMetadata | null {
  if (!isRecord(json)) return null
  const metadata: CampaignMetadata = {
    name: asOptionalString(json.name),
    description: asOptionalString(json.description),
    image: asOptionalString(json.image),
    category: asOptionalString(json.category),
  }
  return (metadata.name ?? metadata.description ?? metadata.image ?? metadata.category) ? metadata : null
}

/**
 * Read a JSON body within the byte cap.
 *
 * @param response Fetch response.
 * @returns Parsed JSON, or null when the body is missing or over the cap.
 */
async function readCappedJson(response: Response): Promise<unknown> {
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > MAX_METADATA_BYTES) return null
  if (response.body === null) return null
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > MAX_METADATA_BYTES) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown
}

/**
 * Fetch and parse the metadata blob; null on blank/unresolvable URIs and any failure, while raw image bytes become a synthetic `{ image }`.
 *
 * @param uri The `metadataUri` pointer.
 * @returns The parsed metadata, a synthetic `{ image }` for raw image bytes, or null when unavailable.
 */
export async function fetchCampaignMetadata(uri: string): Promise<CampaignMetadata | null> {
  const resolved = resolveIpfsUri(uri)
  if (resolved === null || !looksResolvable(uri)) return null
  try {
    const response = await fetch(resolved, {
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(METADATA_TIMEOUT_MS),
    })
    if (!response.ok) {
      logDebug('metadata-load', new Error(`Metadata request failed with status ${response.status.toString()}.`))
      return null
    }
    if ((response.headers.get('content-type') ?? '').startsWith('image/')) return { image: uri }
    const metadata = parseCampaignMetadata(await readCappedJson(response))
    if (metadata === null) logDebug('metadata-load', new Error('Metadata body was empty, malformed, or over the size cap.'))
    return metadata
  } catch (error) {
    logDebug('metadata-load', error)
    return null
  }
}

const IMAGE_EXTENSIONS = ['.gif', '.jpeg', '.jpg', '.png', '.svg', '.webp'] as const

/**
 * Whether the URI path ends in a supported image extension, ignoring the query and hash.
 *
 * @param uri The candidate URI.
 * @returns True when the path ends in an image extension.
 */
function hasImageExtension(uri: string): boolean {
  // split() always yields at least one segment; the fallback satisfies noUncheckedIndexedAccess.
  /* v8 ignore next */
  const path = uri.trim().split(/[?#]/u)[0]?.toLowerCase() ?? ''
  return IMAGE_EXTENSIONS.some((extension) => path.endsWith(extension))
}

/**
 * Resolve a cover only from `ipfs://`; another scheme stays unrendered so a pinned blob cannot swap or track its image.
 *
 * @param uri The cover URI.
 * @returns Gateway URL, or null for a non-IPFS scheme.
 */
function resolveIpfsCover(uri: string): string | null {
  return isIpfsUri(uri) ? resolveIpfsUri(uri) : null
}

/**
 * Best-effort cover URL for a `metadataUri`: the blob's `image` field, or the URI itself when it points straight at an image file; both must be `ipfs://`.
 *
 * @param metadataUri The `metadataUri` pointer.
 * @param metadata The fetched blob, if any.
 * @returns Resolved image URL, or null.
 */
export function resolveImageSrc(metadataUri: string, metadata: CampaignMetadata | null): string | null {
  if (metadata?.image) return resolveIpfsCover(metadata.image)
  if (hasImageExtension(metadataUri)) return resolveIpfsCover(metadataUri)
  return null
}

const MIN_CID_LENGTH = 32

/**
 * Whether a URI is worth a network round-trip: safe `https://` URLs and `ipfs://` pointers with a plausible CID qualify, so seed placeholders are skipped silently.
 *
 * @param uri The `metadataUri` pointer.
 * @returns True when a fetch might succeed.
 */
export function looksResolvable(uri: string): boolean {
  const trimmed = uri.trim()
  if (resolveIpfsUri(trimmed) === null) return false
  if (!trimmed.startsWith(IPFS_PREFIX)) return true
  // split() always yields at least one segment; the fallback satisfies noUncheckedIndexedAccess.
  /* v8 ignore next */
  const firstSegment = trimmed.slice(IPFS_PREFIX.length).split('/')[0] ?? ''
  return firstSegment.length >= MIN_CID_LENGTH
}

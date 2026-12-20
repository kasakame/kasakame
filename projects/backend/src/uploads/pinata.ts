import { PinningError } from '../errors.ts'
import { HTTP_NOT_FOUND } from '../http.ts'
import { DEFAULT_PINATA_API_URL } from '../startup.ts'

const PINATA_FILE_PATH = '/pinning/pinFileToIPFS'
const PINATA_JSON_PATH = '/pinning/pinJSONToIPFS'
const PINATA_UNPIN_PATH = '/pinning/unpin'
const PINATA_TIMEOUT_MS = 30_000

const MAX_FILENAME_LENGTH = 100
const MAX_UPSTREAM_ERROR_LENGTH = 200

function pinataEndpoint(apiUrl: string, path: string): string {
  return `${apiUrl}${path}`
}

/** Target Pinata upload credentials and API base URL. */
interface PinataUploadTarget {
  address: string
  jwt: string
  apiUrl: string
}

// eslint-disable-next-line no-control-regex -- intentional: strip control characters from display names
const CONTROL_CHARS = /[\0-\x1F\x7F]/gu

/**
 * Sanitize a client-supplied display name for Pinata: strip path segments and control characters, never touches disk.
 *
 * @param raw Raw `filename` query value.
 * @returns The trailing path segment, trimmed and capped, or `'upload'`.
 */
export function safeFilename(raw: unknown): string {
  if (typeof raw !== 'string') return 'upload'
  const trimmed = raw
    .slice(Math.max(raw.lastIndexOf('/'), raw.lastIndexOf('\\')) + 1)
    .replaceAll(CONTROL_CHARS, '')
    .trim()
    .slice(0, MAX_FILENAME_LENGTH)
  return trimmed === '' ? 'upload' : trimmed
}

function extractCid(json: unknown): string {
  const cid = typeof json === 'object' && json !== null && 'IpfsHash' in json ? json.IpfsHash : undefined
  if (typeof cid !== 'string' || cid === '') {
    throw new PinningError('pinning returned no CID')
  }
  return cid
}

/** Unpin outcome for the takedown audit trail. */
type UnpinOutcome = 'already-unpinned' | 'unpinned'

/**
 * Consume or cancel a response body so the underlying connection is released; failures are ignored.
 *
 * @param response Fetch response whose body is not otherwise read.
 */
async function drainResponse(response: Response): Promise<void> {
  if (typeof response.text === 'function') {
    await response.text().catch(() => undefined)
    return
  }
  if (response.body) await response.body.cancel().catch(() => undefined)
}

/**
 * Read a bounded, single-line snippet of an upstream error response.
 *
 * @param response Non-OK fetch response.
 * @returns At most `MAX_UPSTREAM_ERROR_LENGTH` characters, or an empty string when unreadable.
 */
async function upstreamErrorSnippet(response: Response): Promise<string> {
  if (typeof response.text !== 'function') {
    await drainResponse(response)
    return ''
  }
  try {
    const text = await response.text()
    return text.replaceAll(/\s+/gu, ' ').trim().slice(0, MAX_UPSTREAM_ERROR_LENGTH)
  } catch {
    await drainResponse(response)
    return ''
  }
}

/**
 * Send one Pinata request with the JWT and a timeout, mapping upstream faults to `PinningError`.
 *
 * @param url Pinata endpoint.
 * @param init Request options.
 * @param init.method HTTP method.
 * @param init.headers Extra request headers.
 * @param init.body Request body.
 * @param allowNotFound Treat a missing CID as success.
 * @param jwt Pinata JWT.
 * @returns The raw Pinata response.
 */
async function pinataRequest(
  url: string,
  init: { method: string; headers?: Record<string, string>; body?: FormData | string },
  allowNotFound: boolean,
  jwt: string,
): Promise<Response> {
  try {
    const response = await fetch(url, {
      ...init,
      headers: { ...init.headers, Authorization: `Bearer ${jwt}` },
      signal: AbortSignal.timeout(PINATA_TIMEOUT_MS),
    })
    if (!response.ok && !(allowNotFound && response.status === HTTP_NOT_FOUND)) {
      const detail = await upstreamErrorSnippet(response)
      const suffix = detail === '' ? '' : `: ${detail}`
      throw new PinningError(`pinning failed with status ${String(response.status)}${suffix}`)
    }
    return response
  } catch (error) {
    if (error instanceof PinningError) throw error
    throw new PinningError('pinning request failed', { cause: error })
  }
}

/**
 * Pin a request and return its CID.
 *
 * @param url Pinata endpoint.
 * @param headers Extra request headers.
 * @param body Request body.
 * @param jwt Pinata JWT.
 * @returns The IPFS CID of the pinned content.
 */
async function pinRequest(url: string, headers: Record<string, string>, body: FormData | string, jwt: string): Promise<string> {
  const response = await pinataRequest(url, { method: 'POST', headers, body }, false, jwt)
  try {
    return extractCid(await response.json())
  } catch (error) {
    if (error instanceof PinningError) throw error
    throw new PinningError('pinning response failed', { cause: error })
  }
}

/**
 * Pin raw image bytes to IPFS via Pinata, tagging the uploader address.
 *
 * @param bytes Image bytes.
 * @param contentType Image MIME type (for example `image/png`).
 * @param filename Display name for the pin (never touches disk).
 * @param target Uploader address, Pinata JWT, and API base URL.
 * @returns The IPFS CID of the pinned file.
 */
export async function pinImage(
  bytes: Uint8Array<ArrayBuffer>,
  contentType: string,
  filename: string,
  target: PinataUploadTarget,
): Promise<string> {
  const { address, jwt, apiUrl } = target
  const form = new FormData()
  form.append('file', new Blob([bytes], { type: contentType }), filename)
  form.append('pinataMetadata', JSON.stringify({ name: filename, keyvalues: { address } }))
  return pinRequest(pinataEndpoint(apiUrl, PINATA_FILE_PATH), {}, form, jwt)
}

/**
 * Unpin a CID from Pinata; an unknown CID counts as already unpinned.
 *
 * @param cid IPFS CID to unpin.
 * @param jwt Pinata JWT.
 * @param apiUrl Pinata API base URL.
 * @returns Whether this run removed it or it was already gone.
 */
export async function unpinCid(cid: string, jwt: string, apiUrl = DEFAULT_PINATA_API_URL): Promise<UnpinOutcome> {
  const response = await pinataRequest(
    pinataEndpoint(apiUrl, `${PINATA_UNPIN_PATH}/${encodeURIComponent(cid)}`),
    { method: 'DELETE' },
    true,
    jwt,
  )
  await drainResponse(response)
  return response.status === HTTP_NOT_FOUND ? 'already-unpinned' : 'unpinned'
}

/**
 * Pin a metadata JSON blob to IPFS via Pinata, named after the campaign title and tagged with the uploader address.
 *
 * @param metadata String fields to pin (`name` and `image` required, the rest optional).
 * @param address Uploader wallet address.
 * @param jwt Pinata JWT.
 * @param apiUrl Pinata API base URL.
 * @returns The IPFS CID of the pinned blob.
 */
export async function pinJson(
  metadata: Record<string, string>,
  address: string,
  jwt: string,
  apiUrl = DEFAULT_PINATA_API_URL,
): Promise<string> {
  return pinRequest(
    pinataEndpoint(apiUrl, PINATA_JSON_PATH),
    { 'content-type': 'application/json' },
    JSON.stringify({ pinataContent: metadata, pinataMetadata: { name: metadata.name, keyvalues: { address } } }),
    jwt,
  )
}

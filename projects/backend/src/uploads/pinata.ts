import { requiredEnv } from '../env.ts'

const PINATA_FILE_URL = 'https://api.pinata.cloud/pinning/pinFileToIPFS'
const PINATA_JSON_URL = 'https://api.pinata.cloud/pinning/pinJSONToIPFS'
const PINATA_TIMEOUT_MS = 30_000

const MAX_FILENAME_LENGTH = 100

/** Pinning failed at the Pinata API (upstream fault) - maps to a 502. */
export class PinningError extends Error {}

/**
 * Read and validate the Pinata JWT.
 *
 * @returns The trimmed JWT.
 */
export function pinataJwt(): string {
  return requiredEnv('PINATA_JWT')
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

/**
 * Send one Pinata request with the JWT and a timeout, mapping upstream faults to `PinningError`.
 *
 * @param url Pinata endpoint.
 * @param headers Extra request headers.
 * @param body Request body.
 * @returns The IPFS CID of the pinned content.
 */
async function pinRequest(url: string, headers: Record<string, string>, body: FormData | string): Promise<string> {
  const jwt = pinataJwt()
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { ...headers, Authorization: `Bearer ${jwt}` },
      body,
      signal: AbortSignal.timeout(PINATA_TIMEOUT_MS),
    })
    if (!response.ok) {
      throw new PinningError(`pinning failed with status ${String(response.status)}`)
    }
    return extractCid(await response.json())
  } catch (error) {
    if (error instanceof PinningError) throw error
    throw new PinningError('pinning request failed', { cause: error })
  }
}

/**
 * Pin raw image bytes to IPFS via Pinata.
 *
 * @param bytes Image bytes.
 * @param contentType Image MIME type (for example `image/png`).
 * @param filename Display name for the pin (never touches disk).
 * @returns The IPFS CID of the pinned file.
 */
export async function pinImage(bytes: Uint8Array<ArrayBuffer>, contentType: string, filename: string): Promise<string> {
  const form = new FormData()
  form.append('file', new Blob([bytes], { type: contentType }), filename)
  form.append('pinataMetadata', JSON.stringify({ name: filename }))
  return pinRequest(PINATA_FILE_URL, {}, form)
}

/**
 * Pin a metadata JSON blob to IPFS via Pinata, named after the campaign title.
 *
 * @param metadata String fields to pin (`name` and `image` required, the rest optional).
 * @returns The IPFS CID of the pinned blob.
 */
export async function pinJson(metadata: Record<string, string>): Promise<string> {
  return pinRequest(
    PINATA_JSON_URL,
    { 'content-type': 'application/json' },
    JSON.stringify({ pinataContent: metadata, pinataMetadata: { name: metadata.name } }),
  )
}

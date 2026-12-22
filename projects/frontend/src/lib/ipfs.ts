import { appEnv } from '../utils/env'

// Pinata dedicated gateway by default: public gateway.pinata.cloud misses our pins and ipfs.io shut down in September 2026.
const DEFAULT_IPFS_GATEWAY = 'https://green-cooperative-koi-991.mypinata.cloud/ipfs/'
const IPFS_PREFIX = 'ipfs://'
const HTTPS_PROTOCOL = 'https:'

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
  if (trimmed.startsWith(IPFS_PREFIX)) {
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

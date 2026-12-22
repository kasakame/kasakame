const CID_V0 = /^Qm[1-9A-HJ-NP-Za-km-z]{44}$/u
// The length pins the base32 form of a 32-byte multihash, the shape Pinata returns.
const CID_V1 = /^b[a-z2-7]{58}$/u
const IPFS_PREFIX = 'ipfs://'

/**
 * Whether a value is a CIDv0 or a base32 CIDv1.
 *
 * @param value Candidate CID.
 * @returns True for the CID syntax accepted by uploads and profiles.
 */
export function isCid(value: string): boolean {
  return CID_V0.test(value) || CID_V1.test(value)
}

/**
 * Extract the CID from an `ipfs://` URI carrying exactly one CID.
 *
 * @param value Candidate URI.
 * @returns The CID, or undefined when the URI is not a plain `ipfs://` CID.
 */
export function cidFromIpfsUri(value: string): string | undefined {
  const trimmed = value.trim()
  if (!trimmed.startsWith(IPFS_PREFIX)) return undefined
  const cid = trimmed.slice(IPFS_PREFIX.length)
  return isCid(cid) ? cid : undefined
}

/**
 * Build the plain `ipfs://` URI for one CID.
 *
 * @param cid Validated CID.
 * @returns The `ipfs://` URI.
 */
export function ipfsUriFromCid(cid: string): string {
  return `${IPFS_PREFIX}${cid}`
}

const CID_V0 = /^Qm[1-9A-HJ-NP-Za-km-z]{44}$/u
// The length pins the base32 form of a 32-byte multihash, the shape Pinata returns.
const CID_V1 = /^b[a-z2-7]{58,}$/u

/**
 * Whether a value is a CIDv0 or a base32 CIDv1.
 *
 * @param value Candidate CID.
 * @returns True for the CID syntax accepted by uploads and profiles.
 */
export function isCid(value: string): boolean {
  return CID_V0.test(value) || CID_V1.test(value)
}

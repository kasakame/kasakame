import { describe, expect, it } from 'vitest'
import { isCid } from './cid.ts'

const CID_V0 = 'QmYwAPJzv9CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
const CID_V1 = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'

describe('isCid', () => {
  it('accepts CIDv0 and CIDv1', () => {
    expect(isCid(CID_V0)).toBe(true)
    expect(isCid(CID_V1)).toBe(true)
  })

  it('rejects malformed values', () => {
    expect(isCid('')).toBe(false)
    expect(isCid('QmAvatar')).toBe(false)
    expect(isCid('Qm00000000000000000000000000000000000000000000')).toBe(false)
    expect(isCid('Bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi')).toBe(false)
    expect(isCid(`${CID_V0}/cover.png`)).toBe(false)
  })
})

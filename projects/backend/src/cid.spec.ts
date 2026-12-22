import { describe, expect, it } from 'vitest'
import { cidFromIpfsUri, isCid } from './cid.ts'
import { CID_V0, CID_V1 } from './test-fixtures.ts'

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
    expect(isCid(CID_V1.slice(0, -1))).toBe(false)
  })
})

describe('cidFromIpfsUri', () => {
  it('extracts trimmed plain ipfs URIs', () => {
    expect(cidFromIpfsUri(`ipfs://${CID_V0}`)).toBe(CID_V0)
    expect(cidFromIpfsUri(`  ipfs://${CID_V1}  `)).toBe(CID_V1)
    expect(cidFromIpfsUri(`https://example.com/ipfs/${CID_V0}`)).toBeUndefined()
    expect(cidFromIpfsUri(`ipfs://${CID_V0}/cover.png`)).toBeUndefined()
    expect(cidFromIpfsUri('')).toBeUndefined()
  })
})

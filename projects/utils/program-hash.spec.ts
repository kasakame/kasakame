import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { programHash, specProgramHash } from './program-hash.js'

const approval = new Uint8Array([1, 2, 3])
const clear = new Uint8Array([4, 5])

describe('programHash', () => {
  it('binds the approval length and both programs', () => {
    const expected = createHash('sha256').update(Buffer.from('0000000000000003', 'hex')).update(approval).update(clear).digest('hex')
    const hash = programHash(approval, clear)
    expect(hash).toHaveLength(32)
    expect(Buffer.from(hash).toString('hex')).toBe(expected)
  })
})

describe('specProgramHash', () => {
  it('hashes the base64 bytecode from an ARC-56 spec', () => {
    const spec = {
      byteCode: {
        approval: Buffer.from(approval).toString('base64'),
        clear: Buffer.from(clear).toString('base64'),
      },
    }
    expect(specProgramHash(spec, 'fallback')).toStrictEqual(programHash(approval, clear))
  })

  it('uses the spec name in the missing-bytecode error', () => {
    expect(() => specProgramHash({ name: 'Campaign' }, 'fallback')).toThrow('Campaign has no byteCode')
  })

  it('uses the fallback name when the spec has no name', () => {
    expect(() => specProgramHash({}, 'Campaign.arc56.json')).toThrow('Campaign.arc56.json has no byteCode')
  })
})

import { describe, expect, it } from 'vitest'
import { PERA_ARC52_VECTOR } from './pera.js'

describe('PERA_ARC52_VECTOR', () => {
  it('holds a 24-word mnemonic and an Algorand address', () => {
    expect(PERA_ARC52_VECTOR.mnemonic.split(/\s+/u)).toHaveLength(24)
    expect(PERA_ARC52_VECTOR.address).toMatch(/^[A-Z2-7]{58}$/u)
  })
})

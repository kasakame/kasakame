import { describe, expect, it } from 'vitest'
import { VAULT_FAILED, VAULT_OPEN, vaultBox } from '../test-fixtures.js'
import { expiredRefundEndsAt } from './vault.js'

describe('expiredRefundEndsAt', () => {
  it('returns undefined for a non-failed box', () => {
    expect(expiredRefundEndsAt(vaultBox(VAULT_OPEN), 2_000n, 100n)).toBeUndefined()
  })

  it('returns the window end only after it has passed', () => {
    const box = vaultBox(VAULT_FAILED, { settledAt: 1_000n })

    expect(expiredRefundEndsAt(box, 1_100n, 100n)).toBeUndefined()
    expect(expiredRefundEndsAt(box, 1_101n, 100n)).toBe(1_100n)
  })
})

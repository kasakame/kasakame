import type { AlgorandClient } from '@algorandfoundation/algokit-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { loggerMock } from '../runtime/test-fixtures.js'
import { minimumFee } from './fees.js'

vi.mock('../runtime/log.js', async () => (await import('../runtime/test-fixtures.js')).runtimeLogModule)

beforeEach(() => {
  vi.clearAllMocks()
})

describe('minimumFee', () => {
  it('reads and logs the current minimum fee', async () => {
    const getSuggestedParams = vi.fn<() => Promise<{ minFee: number }>>().mockResolvedValue({ minFee: 1_000 })
    // eslint-disable-next-line no-restricted-syntax, @typescript-eslint/no-unsafe-type-assertion -- partial fake for the fee read.
    const algorand = { getSuggestedParams } as unknown as AlgorandClient

    await expect(minimumFee(algorand)).resolves.toBe(1_000n)
    expect(loggerMock.debug).toHaveBeenCalledWith('fees.minimum', { minFee: '1000' })
  })
})

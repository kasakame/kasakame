import type { AlgorandClient } from '@algorandfoundation/algokit-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setSdkLogger } from '../runtime/log.js'
import { loggerMock } from '../test/logger.js'
import { fetchMinimumFee } from './fees.js'

beforeEach(() => {
  setSdkLogger(loggerMock)
})

describe('fetchMinimumFee', () => {
  it('reads and logs the current minimum fee', async () => {
    const getSuggestedParams = vi.fn<() => Promise<{ minFee: number }>>().mockResolvedValue({ minFee: 1_000 })
    // eslint-disable-next-line no-restricted-syntax, @typescript-eslint/no-unsafe-type-assertion -- partial fake for the fee read.
    const algorand = { getSuggestedParams } as unknown as AlgorandClient

    await expect(fetchMinimumFee(algorand)).resolves.toBe(1_000n)
    expect(loggerMock.debug).toHaveBeenCalledWith('fees.minimum', { minFee: '1000' })
  })
})

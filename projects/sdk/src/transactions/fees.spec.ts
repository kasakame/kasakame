import type { AlgorandClient } from '@algorandfoundation/algokit-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { minimumFee } from './fees.js'

const loggerMock = vi.hoisted(() => ({
  debug: vi.fn<(...args: unknown[]) => unknown>(),
  info: vi.fn<(...args: unknown[]) => unknown>(),
  warn: vi.fn<(...args: unknown[]) => unknown>(),
  error: vi.fn<(...args: unknown[]) => unknown>(),
}))

vi.mock('../runtime/log.js', () => ({ sdkLogger: () => loggerMock }))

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

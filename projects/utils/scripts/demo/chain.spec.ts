/* eslint-disable @typescript-eslint/no-unsafe-type-assertion, no-restricted-syntax -- test doubles for the algod client */
import type { AlgorandClient } from '@algorandfoundation/algokit-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { chainTimestamp } from './chain'

function algorandMock(timestamp: bigint): AlgorandClient {
  return {
    client: {
      algod: {
        status: () => ({ do: () => Promise.resolve({ lastRound: 7n }) }),
        block: () => ({ headerOnly: () => ({ do: () => Promise.resolve({ block: { header: { timestamp } } }) }) }),
      },
    },
  } as unknown as AlgorandClient
}

afterEach(() => {
  vi.useRealTimers()
})

describe('chainTimestamp', () => {
  it('reads the latest block header timestamp', async () => {
    await expect(chainTimestamp(algorandMock(1_700_000_000n))).resolves.toBe(1_700_000_000n)
  })

  it('falls back to wall-clock time before the first block', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    await expect(chainTimestamp(algorandMock(0n))).resolves.toBe(1_767_225_600n)
  })
})

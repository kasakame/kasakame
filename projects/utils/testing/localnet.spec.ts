/* eslint-disable @typescript-eslint/no-unsafe-type-assertion, no-restricted-syntax -- test doubles for the SDK client and fixture */
import type { AlgorandClient } from '@algorandfoundation/algokit-utils'
import type { AlgorandFixture } from '@algorandfoundation/algokit-utils/types/testing'
import { describe, expect, it, vi } from 'vitest'
import { accountInfo, advanceTime, appSnapshot, balanceOf, minBalanceOf } from './localnet.js'

const setBlockOffsetTimestamp = vi.fn<(offset: number) => { do: () => Promise<unknown> }>()
const getApplicationByID = vi.fn<(appId: number) => { do: () => Promise<unknown> }>()
const payment = vi.fn<(args: Record<string, unknown>) => Promise<unknown>>()

function algorandMock(): AlgorandClient {
  return {
    account: {
      getInformation: vi
        .fn<(address: string) => Promise<{ balance: { microAlgo: bigint }; minBalance: { microAlgo: bigint } }>>()
        .mockResolvedValue({ balance: { microAlgo: 10n }, minBalance: { microAlgo: 4n } }),
    },
    client: {
      algod: { getApplicationByID, setBlockOffsetTimestamp },
    },
    send: { payment },
  } as unknown as AlgorandClient
}

describe('accountInfo', () => {
  it('maps the SDK amounts', async () => {
    await expect(accountInfo(algorandMock(), 'ADDRESS')).resolves.toStrictEqual({ balance: 10n, minBalance: 4n })
  })
})

describe('balanceOf and minBalanceOf', () => {
  it('read the matching fields', async () => {
    await expect(balanceOf(algorandMock(), 'ADDRESS')).resolves.toBe(10n)
    await expect(minBalanceOf(algorandMock(), 'ADDRESS')).resolves.toBe(4n)
  })
})

describe('appSnapshot', () => {
  it('rejects an app with no params', async () => {
    getApplicationByID.mockReturnValue({ do: vi.fn<() => Promise<unknown>>().mockResolvedValue({ params: undefined }) })
    await expect(appSnapshot(algorandMock(), 1n)).rejects.toThrow('app 1 has no params')
  })

  it('normalizes and sorts the global state', async () => {
    getApplicationByID.mockReturnValue({
      do: vi.fn<() => Promise<unknown>>().mockResolvedValue({
        params: {
          approvalProgram: new Uint8Array([1]),
          clearStateProgram: new Uint8Array([2]),
          version: undefined,
          globalState: [
            { key: new Uint8Array([2]), value: { bytes: new Uint8Array([3]), uint: 9n } },
            { key: new Uint8Array([1]), value: { bytes: new Uint8Array(), uint: 0n } },
          ],
        },
      }),
    })
    await expect(appSnapshot(algorandMock(), 1n)).resolves.toStrictEqual({
      approval: 'AQ==',
      clear: 'Ag==',
      version: '0',
      global: [
        { key: 'Ag==', bytes: 'Aw==', uint: '9' },
        { key: 'AQ==', bytes: '', uint: '0' },
      ],
    })
  })

  it('defaults a missing global state', async () => {
    getApplicationByID.mockReturnValue({
      do: vi.fn<() => Promise<unknown>>().mockResolvedValue({
        params: {
          approvalProgram: new Uint8Array(),
          clearStateProgram: new Uint8Array(),
          version: 3,
        },
      }),
    })
    await expect(appSnapshot(algorandMock(), 1n)).resolves.toStrictEqual({
      approval: '',
      clear: '',
      version: '3',
      global: [],
    })
  })
})

describe('advanceTime', () => {
  it('sets the offset, mines a block, and resets it', async () => {
    const algorand = algorandMock()
    payment.mockResolvedValue({})
    setBlockOffsetTimestamp.mockReturnValue({ do: vi.fn<() => Promise<unknown>>().mockResolvedValue({}) })
    const fixture = { context: { algorand, testAccount: { addr: 'TEST' } } } as unknown as AlgorandFixture

    await advanceTime(fixture, 60)

    expect(setBlockOffsetTimestamp).toHaveBeenNthCalledWith(1, 60)
    expect(setBlockOffsetTimestamp).toHaveBeenNthCalledWith(2, 0)
    expect(payment).toHaveBeenCalledWith(expect.objectContaining({ sender: 'TEST', receiver: 'TEST' }))
  })

  it('resets the offset when the block payment fails', async () => {
    const algorand = algorandMock()
    payment.mockRejectedValueOnce(new Error('payment failed'))
    setBlockOffsetTimestamp.mockReturnValue({ do: vi.fn<() => Promise<unknown>>().mockResolvedValue({}) })
    const fixture = { context: { algorand, testAccount: { addr: 'TEST' } } } as unknown as AlgorandFixture

    await expect(advanceTime(fixture, 60)).rejects.toThrow('payment failed')
    expect(setBlockOffsetTimestamp).toHaveBeenCalledTimes(2)
  })
})

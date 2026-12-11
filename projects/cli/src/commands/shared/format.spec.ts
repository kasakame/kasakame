import { MAX_UINT64 } from '@kasakame/constants'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { formatDeadline, printConfirmation, printTable } from './format.js'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('formatDeadline', () => {
  it('formats a UNIX timestamp as an ISO-like UTC minute', () => {
    expect(formatDeadline(1_000n)).toBe('1970-01-01 00:16 UTC')
  })

  it('returns a stable label for timestamps outside the Date range', () => {
    expect(formatDeadline(MAX_UINT64)).toBe('out of range')
  })
})

describe('printTable', () => {
  it('pads short rows and tolerates cells beyond the headers', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})

    printTable('title', 'empty', ['a', 'b'], [['x'], ['x', 'y', 'z', 'w']])

    expect(log).toHaveBeenCalledWith('title:')
    expect(log).toHaveBeenCalledWith('a  b')
    expect(log).toHaveBeenCalledWith('x')
    expect(log).toHaveBeenCalledWith('x  y  z  w')
  })
})

describe('printConfirmation', () => {
  it('prints round, primary tx id, and explorer link outside debug', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    printConfirmation({ txIds: ['TX0'], confirmedRound: 99n, appId: 42n }, { network: 'testnet' }, 150)

    expect(log).toHaveBeenNthCalledWith(1, 'Confirmed in round 99.')
    expect(log).toHaveBeenNthCalledWith(2, 'Transaction: TX0')
    expect(log).toHaveBeenNthCalledWith(3, 'Explorer: https://lora.algokit.io/testnet/tx/TX0')
    expect(error).not.toHaveBeenCalled()
  })

  it('prints every group tx id and confirmation metadata to stderr at debug', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    printConfirmation(
      {
        txIds: ['TX0', 'TX1', 'TX2'],
        confirmedRound: 99n,
        appId: 42n,
        position: 0,
        amount: 1_500_000n,
      },
      { network: 'testnet', logLevel: 'debug' },
      412,
    )

    expect(log).toHaveBeenNthCalledWith(1, 'Confirmed in round 99.')
    expect(log).toHaveBeenNthCalledWith(2, 'Transaction: TX0')
    expect(log).toHaveBeenNthCalledWith(3, 'Explorer: https://lora.algokit.io/testnet/tx/TX0')
    expect(error).toHaveBeenNthCalledWith(1, '[detail] confirmation: txCount=3 round=99 appId=42 position=0 amount=1.5 ALGO durationMs=412')
    expect(error).toHaveBeenNthCalledWith(2, '[detail] tx[0]: TX0')
    expect(error).toHaveBeenNthCalledWith(3, '[detail] tx[1]: TX1')
    expect(error).toHaveBeenNthCalledWith(4, '[detail] tx[2]: TX2')
  })

  it('omits the explorer link on custom networks and omits absent debug fields', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    printConfirmation({ txIds: ['TX0'] }, { network: 'custom', logLevel: 'debug' })

    expect(log).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalledWith('Transaction: TX0')
    expect(error).toHaveBeenNthCalledWith(1, '[detail] confirmation: txCount=1')
    expect(error).toHaveBeenNthCalledWith(2, '[detail] tx[0]: TX0')
  })

  it('handles confirmations without tx ids', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    printConfirmation({ txIds: [] }, { network: 'testnet', logLevel: 'debug' })

    expect(log).not.toHaveBeenCalled()
    expect(error).toHaveBeenCalledTimes(1)
    expect(error).toHaveBeenCalledWith('[detail] confirmation: txCount=0')
  })
})

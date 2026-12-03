import { beforeEach, describe, expect, it } from 'vitest'
import { setSdkLogger } from '../runtime/log.js'
import { chainMocks, resetChainMocks } from '../test/chain.js'
import { loggerMock } from '../test/logger.js'
import { configureTestSdk } from '../test/sdk.js'
import { fetchChainTimestamp } from './clock.js'

describe('chain timestamp', () => {
  beforeEach(() => {
    resetChainMocks()
    configureTestSdk()
  })

  it('reads the latest block header timestamp and logs it', async () => {
    const { debug } = loggerMock
    setSdkLogger(loggerMock)
    chainMocks.algodStatus.mockResolvedValue({ lastRound: 42n })
    chainMocks.algodBlock.mockResolvedValue({ block: { header: { timestamp: 123n } } })

    expect(await fetchChainTimestamp()).toStrictEqual(123n)
    expect(chainMocks.algodBlock).toHaveBeenCalledWith(42n, true)
    const call = debug.mock.calls.find(([event]) => event === 'chain.timestamp')?.[1]
    expect(call).toMatchObject({ round: '42', timestamp: '123' })
    expect(call?.durationMs).toStrictEqual(expect.any(Number))
  })
})

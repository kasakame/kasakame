import { beforeEach, describe, expect, it } from 'vitest'
import { SdkError } from '../errors.js'
import { OPERATIONS } from '../operations.js'
import { setSdkLogger } from '../runtime/log.js'
import { chainMocks, resetChainMocks } from '../test/chain.js'
import { loggerMock } from '../test/logger.js'
import { logicError } from '../test/logic-error.js'
import { configureTestSdk, resetTestSdk } from '../test/sdk.js'
import { prepareWrite, retryOnStaleProof, submit } from './submit.js'

beforeEach(() => {
  setSdkLogger(loggerMock)
})

describe('submission wrappers', () => {
  it('submit returns the result or throws a typed failure', async () => {
    await expect(submit(OPERATIONS.claim, () => Promise.resolve('ok'), 9n)).resolves.toBe('ok')

    const withApp = await submit(OPERATIONS.claim, () => Promise.reject(new Error('campaign is not open')), 9n).catch(
      (error: unknown) => error,
    )
    expect(withApp).toMatchObject({ type: 'contract', operation: 'claim', appId: 9n })
    expect(loggerMock.warn).toHaveBeenCalledWith('claim.failed', {
      appId: '9',
      error: { type: 'contract', code: 'campaign-is-not-open', message: 'campaign is not open', name: 'SdkError' },
    })

    const withoutApp = await submit(OPERATIONS.createCampaign, () => Promise.reject(new Error('boom'))).catch((error: unknown) => error)
    expect(withoutApp).toBeInstanceOf(SdkError)
    expect(withoutApp).toMatchObject({ type: 'unknown', operation: 'createCampaign' })
    expect(loggerMock.error).toHaveBeenCalledWith('campaign.create.failed', {
      error: { type: 'unknown', message: 'boom', name: 'SdkError' },
    })
  })

  it('prepareWrite returns the session config and current minimum fee', async () => {
    resetChainMocks()
    configureTestSdk()
    await expect(prepareWrite(OPERATIONS.claim, 9n)).resolves.toMatchObject({ minFee: 1_000n })
  })

  it('prepareWrite classifies and logs a missing session config', async () => {
    resetTestSdk()
    setSdkLogger(loggerMock)

    const failure = await prepareWrite(OPERATIONS.deleteCampaign, 9n).catch((error: unknown) => error)
    expect(failure).toMatchObject({ type: 'validation', code: 'sdk-not-configured', operation: 'deleteCampaign', appId: 9n })
    const logged = loggerMock.warn.mock.calls.find(([event]) => event === 'campaign.delete.failed')?.[1]
    expect(logged).toMatchObject({ appId: '9', error: { type: 'validation', code: 'sdk-not-configured' } })
  })

  it('prepareWrite classifies and logs a minimum-fee read failure', async () => {
    resetChainMocks()
    configureTestSdk()
    setSdkLogger(loggerMock)
    chainMocks.getSuggestedParams.mockRejectedValueOnce(Object.assign(new Error('service unavailable'), { status: 503 }))

    const failure = await prepareWrite(OPERATIONS.claim, 9n).catch((error: unknown) => error)
    expect(failure).toMatchObject({ type: 'network', operation: 'claim', appId: 9n })
    expect(loggerMock.error).toHaveBeenCalledWith('claim.failed', expect.objectContaining({ appId: '9' }))
  })

  it('retryOnStaleProof returns the first successful value', async () => {
    await expect(retryOnStaleProof(() => Promise.resolve('ok'), OPERATIONS.pledge, 9n)).resolves.toStrictEqual({ value: 'ok' })
  })

  it('retryOnStaleProof retries a stale proof once', async () => {
    let calls = 0
    const run = (): Promise<string> => {
      calls += 1
      if (calls === 1) return Promise.reject(new Error('stale or forged frontier'))
      return Promise.resolve('ok')
    }

    await expect(retryOnStaleProof(run, OPERATIONS.pledge, 9n)).resolves.toStrictEqual({ value: 'ok' })
    expect(calls).toBe(2)
    expect(loggerMock.debug).toHaveBeenCalledWith('pledge.proof-retry', {
      appId: '9',
      message: 'stale or forged frontier',
    })
    expect(loggerMock.warn).not.toHaveBeenCalled()
  })

  it('includes the leaf context and tx id in the stale-proof retry event', async () => {
    let calls = 0
    const failure = logicError('stale or forged frontier', 'TX1', { tealLine: 0 })
    const run = (): Promise<string> => {
      calls += 1
      if (calls === 1) return Promise.reject(failure)
      return Promise.resolve('ok')
    }

    await expect(retryOnStaleProof(run, OPERATIONS.cancelPledge, 9n, { position: 3, amount: 1_000_000n })).resolves.toStrictEqual({
      value: 'ok',
    })
    expect(loggerMock.debug).toHaveBeenCalledWith('pledge.cancel.proof-retry', {
      appId: '9',
      position: 3,
      amount: '1000000',
      message: failure.message,
      txId: 'TX1',
    })
  })

  it('retryOnStaleProof returns a second stale proof failure', async () => {
    const outcome = await retryOnStaleProof(() => Promise.reject(new Error('stale or forged frontier')), OPERATIONS.cancelPledge, 9n)

    expect(outcome).toMatchObject({ error: { type: 'contract', operation: 'cancelPledge', appId: 9n } })
  })

  it('retryOnStaleProof does not retry another failure', async () => {
    let calls = 0
    const outcome = await retryOnStaleProof(
      () => {
        calls += 1
        return Promise.reject(new Error('boom'))
      },
      OPERATIONS.refund,
      9n,
    )

    expect(outcome).toMatchObject({ error: { type: 'unknown', operation: 'refund', appId: 9n } })
    expect(calls).toBe(1)
  })
})

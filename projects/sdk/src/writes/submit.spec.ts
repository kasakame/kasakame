import { beforeEach, describe, expect, it } from 'vitest'
import { setSdkLogger } from '../runtime/log.js'
import { loggerMock } from '../test/logger.js'
import { logicError } from '../test/logic-error.js'
import { SdkError } from '../chain/errors.js'
import { submitWithClassification, submitWithFreshProof } from './submit.js'

beforeEach(() => {
  setSdkLogger(loggerMock)
})

describe('submission wrappers', () => {
  it('submitWithClassification returns the result or throws a typed failure', async () => {
    await expect(submitWithClassification('claim', () => Promise.resolve('ok'), 9n)).resolves.toBe('ok')

    const withApp = await submitWithClassification('claim', () => Promise.reject(new Error('campaign is not open')), 9n).catch(
      (error: unknown) => error,
    )
    expect(withApp).toMatchObject({ type: 'routing', operation: 'claim', appId: 9n })
    expect(loggerMock.warn).toHaveBeenCalledWith('claim.failed', {
      appId: '9',
      error: { type: 'routing', code: 'campaign-not-open', message: 'campaign is not open', name: 'SdkError' },
    })

    const withoutApp = await submitWithClassification('createCampaign', () => Promise.reject(new Error('boom'))).catch(
      (error: unknown) => error,
    )
    expect(withoutApp).toBeInstanceOf(SdkError)
    expect(withoutApp).toMatchObject({ type: 'unknown', operation: 'createCampaign' })
    expect(loggerMock.error).toHaveBeenCalledWith('campaign.create.failed', {
      error: { type: 'unknown', message: 'boom', name: 'SdkError' },
    })
  })

  it('submitWithFreshProof retries a stale proof once', async () => {
    let calls = 0
    const run = (): Promise<string> => {
      calls += 1
      if (calls === 1) return Promise.reject(new Error('stale or forged frontier'))
      return Promise.resolve('ok')
    }

    await expect(submitWithFreshProof(run, 'pledge', 9n)).resolves.toBe('ok')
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

    await expect(submitWithFreshProof(run, 'cancelPledge', 9n, { position: 3, amount: 1_000_000n })).resolves.toBe('ok')
    expect(loggerMock.debug).toHaveBeenCalledWith('pledge.cancel.proof-retry', {
      appId: '9',
      position: 3,
      amount: '1000000',
      message: failure.message,
      txId: 'TX1',
    })
  })

  it('submitWithFreshProof surfaces a second stale proof', async () => {
    const failure = await submitWithFreshProof(() => Promise.reject(new Error('stale or forged frontier')), 'cancelPledge', 9n).catch(
      (error: unknown) => error,
    )

    expect(failure).toMatchObject({ type: 'stale-proof', operation: 'cancelPledge', appId: 9n })
  })

  it('submitWithFreshProof does not retry another failure', async () => {
    let calls = 0
    const failure = await submitWithFreshProof(
      () => {
        calls += 1
        return Promise.reject(new Error('boom'))
      },
      'refund',
      9n,
    ).catch((error: unknown) => error)

    expect(failure).toMatchObject({ type: 'unknown', operation: 'refund', appId: 9n })
    expect(calls).toBe(1)
  })
})

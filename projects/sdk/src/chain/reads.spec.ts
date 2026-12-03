import assert from 'node:assert/strict'
import { beforeEach, describe, expect, it } from 'vitest'
import { setSdkLogger } from '../runtime/log.js'
import { SdkError } from '../runtime/sdk-error.js'
import { loggerMock } from '../test/logger.js'
import { logicError } from '../test/logic-error.js'
import { logAbsenceSkip, logReadSkip, read } from './reads.js'

beforeEach(() => {
  setSdkLogger(loggerMock)
})

function rejectRead(error: Error): Promise<string> {
  return Promise.reject(error)
}

describe('read', () => {
  it('returns the read result', async () => {
    await expect(read({ operation: 'getCampaign' }, () => Promise.resolve('ok'))).resolves.toBe('ok')
    expect(loggerMock.debug).not.toHaveBeenCalled()
  })

  it('skips a missing box and logs the reason with the app id', async () => {
    const result = await read({ operation: 'fetchVaultBox', appId: 9n, skip: 'vault-box-missing' }, () =>
      rejectRead(new SdkError('unknown', 'box not found')),
    )

    expect(result).toBeUndefined()
    expect(loggerMock.debug).toHaveBeenCalledWith('vault.box.missing', {
      appId: '9',
    })
  })

  it('skips a not-found read without an app id', async () => {
    const result = await read({ operation: 'getCampaign', skip: 'campaign-not-found' }, () =>
      rejectRead(new SdkError('not-found', 'application 9 not found')),
    )

    expect(result).toBeUndefined()
    expect(loggerMock.debug).toHaveBeenCalledWith('campaign.read.skipped', { reason: 'not-found' })
  })

  it('logs an unexpected failure at error with the tx id', async () => {
    const failure = new SdkError('network', 'down', { txId: 'TX' })
    const thrown = await read({ operation: 'listCampaigns' }, () => Promise.reject(failure)).catch((error: unknown) => error)
    assert(thrown instanceof SdkError)
    expect(thrown).toMatchObject({ type: 'network', operation: 'listCampaigns', txId: 'TX', message: 'down' })
    expect(thrown.cause).toBe(failure)

    expect(loggerMock.error).toHaveBeenCalledWith(
      'campaigns.list.failed',
      expect.objectContaining({
        error: { type: 'network', txId: 'TX', message: 'down', name: 'SdkError' },
      }),
    )
  })

  it('logs read diagnostics through the shared failure logger', async () => {
    const failure = logicError('campaign is not open', 'TX1', {
      program: ['line1', 'line2', 'line3'],
      tealLine: 2,
    })
    const thrown = await read({ operation: 'getCampaign', appId: 9n }, () => Promise.reject(failure)).catch((error: unknown) => error)
    assert(thrown instanceof SdkError)
    expect(thrown).toMatchObject({ type: 'routing', code: 'campaign-is-not-open', txId: 'TX1' })

    expect(loggerMock.debug).toHaveBeenCalledWith('contract.diagnostic', {
      operation: 'getCampaign',
      appId: '9',
      txId: 'TX1',
      pc: 1,
      trace: ['line1', 'line2', 'line3 <--- Error'],
    })
    expect(loggerMock.warn).toHaveBeenCalledWith(
      'campaign.read.failed',
      expect.objectContaining({
        appId: '9',
        error: { type: 'routing', code: 'campaign-is-not-open', txId: 'TX1', message: failure.message, name: 'SdkError' },
      }),
    )
  })

  it('logs an expected failure at warn without a tx id', async () => {
    const failure = new SdkError('routing', 'campaign is not open')
    const thrown = await read({ operation: 'getCampaign', appId: 9n }, () => Promise.reject(failure)).catch((error: unknown) => error)
    assert(thrown instanceof SdkError)
    expect(thrown).toMatchObject({ type: 'routing', operation: 'getCampaign', appId: 9n, message: 'campaign is not open' })
    expect(thrown.cause).toBe(failure)

    expect(loggerMock.warn).toHaveBeenCalledWith(
      'campaign.read.failed',
      expect.objectContaining({
        appId: '9',
        error: { type: 'routing', message: 'campaign is not open', name: 'SdkError' },
      }),
    )
  })

  it('returns undefined without logging when the operation has no skip event', async () => {
    const result = await read({ operation: 'fetchChainTimestamp', skip: 'campaign-not-found' }, () =>
      rejectRead(new SdkError('not-found', 'application 9 not found')),
    )

    expect(result).toBeUndefined()
    expect(loggerMock.debug).not.toHaveBeenCalled()
  })

  it('does not skip a different failure when a skip is configured', async () => {
    const failure = new SdkError('network', 'down')
    const thrown = await read({ operation: 'fetchVaultBox', skip: 'vault-box-missing' }, () => Promise.reject(failure)).catch(
      (error: unknown) => error,
    )
    assert(thrown instanceof SdkError)
    expect(thrown).toMatchObject({ type: 'network', operation: 'fetchVaultBox', message: 'down' })
    expect(loggerMock.error).toHaveBeenCalledOnce()
  })

  it('logs a skipped read without an app id', () => {
    logReadSkip('getCampaign', 'not-a-campaign')
    expect(loggerMock.debug).toHaveBeenCalledWith('campaign.read.skipped', { reason: 'not-a-campaign' })
  })

  it('logs an absence through the table skip reason', () => {
    logAbsenceSkip('getCampaign', 'campaign-not-indexed', 9n)
    expect(loggerMock.debug).toHaveBeenCalledWith('campaign.read.skipped', { appId: '9', reason: 'not-indexed' })
  })
})

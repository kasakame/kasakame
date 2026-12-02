import assert from 'node:assert/strict'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SdkError } from '../runtime/sdk-error.js'
import { logReadSkipped, readWithClassification } from './read.js'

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

function rejectRead(error: Error): Promise<string> {
  return Promise.reject(error)
}

describe('readWithClassification', () => {
  it('returns the read result', async () => {
    await expect(readWithClassification({ operation: 'getCampaign' }, () => Promise.resolve('ok'))).resolves.toBe('ok')
    expect(loggerMock.debug).not.toHaveBeenCalled()
  })

  it('skips a missing box and logs the reason with the app id', async () => {
    const result = await readWithClassification({ operation: 'fetchVaultBox', appId: 9n, skip: 'missing-box' }, () =>
      rejectRead(new SdkError('unknown', 'box not found')),
    )

    expect(result).toBeUndefined()
    expect(loggerMock.debug).toHaveBeenCalledWith('vault.box.missing', {
      appId: '9',
    })
  })

  it('skips a not-found read without an app id', async () => {
    const result = await readWithClassification({ operation: 'getCampaign', skip: 'not-found' }, () =>
      rejectRead(new SdkError('not-found', 'application 9 not found')),
    )

    expect(result).toBeUndefined()
    expect(loggerMock.debug).toHaveBeenCalledWith('campaign.read.skipped', { reason: 'not-found' })
  })

  it('logs an unexpected failure at error with the tx id', async () => {
    const failure = new SdkError('network', 'down', { txId: 'TX' })
    const thrown = await readWithClassification({ operation: 'listCampaigns' }, () => Promise.reject(failure)).catch(
      (error: unknown) => error,
    )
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

  it('logs an expected failure at warn without a tx id', async () => {
    const failure = new SdkError('routing', 'campaign is not open')
    const thrown = await readWithClassification({ operation: 'getCampaign', appId: 9n }, () => Promise.reject(failure)).catch(
      (error: unknown) => error,
    )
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
    const result = await readWithClassification({ operation: 'fetchChainTimestamp', skip: 'not-found' }, () =>
      rejectRead(new SdkError('not-found', 'application 9 not found')),
    )

    expect(result).toBeUndefined()
    expect(loggerMock.debug).not.toHaveBeenCalled()
  })

  it('does not skip a different failure when a skip is configured', async () => {
    const failure = new SdkError('network', 'down')
    const thrown = await readWithClassification({ operation: 'fetchVaultBox', skip: 'missing-box' }, () => Promise.reject(failure)).catch(
      (error: unknown) => error,
    )
    assert(thrown instanceof SdkError)
    expect(thrown).toMatchObject({ type: 'network', operation: 'fetchVaultBox', message: 'down' })
    expect(loggerMock.error).toHaveBeenCalledOnce()
  })

  it('logs a skipped read without an app id', () => {
    logReadSkipped('getCampaign', 'not-a-campaign')
    expect(loggerMock.debug).toHaveBeenCalledWith('campaign.read.skipped', { reason: 'not-a-campaign' })
  })
})

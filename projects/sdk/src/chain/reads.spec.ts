import assert from 'node:assert/strict'
import { beforeEach, describe, expect, it } from 'vitest'
import { SdkError } from '../errors.js'
import { OPERATIONS } from '../operations.js'
import { getSdkConfig, setSdkSession } from '../runtime/config.js'
import { setSdkLogger } from '../runtime/log.js'
import { fakeAlgorand } from '../test/chain.js'
import { loggerMock } from '../test/logger.js'
import { logicError } from '../test/logic-error.js'
import { configureTestSdk } from '../test/sdk.js'
import { read, startRead } from './reads.js'

beforeEach(() => {
  configureTestSdk()
  setSdkLogger(loggerMock)
})

function rejectRead(error: Error): Promise<string> {
  return Promise.reject(error)
}

describe('read', () => {
  it('returns the read result', async () => {
    await expect(read({ operation: OPERATIONS.fetchCampaign }, () => Promise.resolve('ok'))).resolves.toBe('ok')
    expect(loggerMock.debug).not.toHaveBeenCalled()
  })

  it('skips a missing box and logs the reason with the app id', async () => {
    const result = await read({ operation: OPERATIONS.fetchVaultBox, appId: 9n, skip: 'vault-box-missing' }, () =>
      rejectRead(new SdkError('unknown', 'box not found')),
    )

    expect(result).toBeUndefined()
    expect(loggerMock.debug).toHaveBeenCalledWith('vault.box.missing', {
      appId: '9',
    })
  })

  it('skips a not-found read without an app id', async () => {
    const result = await read({ operation: OPERATIONS.fetchCampaign, skip: 'campaign-not-found' }, () =>
      rejectRead(new SdkError('lookup', 'application 9 not found')),
    )

    expect(result).toBeUndefined()
    expect(loggerMock.debug).toHaveBeenCalledWith('campaign.read.skipped', { reason: 'lookup' })
  })

  it('logs an unexpected failure at error with the tx id', async () => {
    const failure = new SdkError('network', 'down', { txId: 'TX' })
    const thrown = await read({ operation: OPERATIONS.listCampaigns }, () => Promise.reject(failure)).catch((error: unknown) => error)
    assert(thrown instanceof SdkError)
    expect(thrown).toMatchObject({ type: 'network', operation: OPERATIONS.listCampaigns.name, txId: 'TX', message: 'down' })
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
    const thrown = await read({ operation: OPERATIONS.fetchCampaign, appId: 9n }, () => Promise.reject(failure)).catch(
      (error: unknown) => error,
    )
    assert(thrown instanceof SdkError)
    expect(thrown).toMatchObject({ type: 'contract', code: 'campaign-is-not-open', txId: 'TX1' })

    expect(loggerMock.warn).toHaveBeenCalledWith(
      'campaign.read.failed',
      expect.objectContaining({
        appId: '9',
        error: {
          type: 'contract',
          code: 'campaign-is-not-open',
          txId: 'TX1',
          message: failure.message,
          name: 'SdkError',
          pc: 1,
          trace: ['line1', 'line2', 'line3 <--- Error'],
        },
      }),
    )
    expect(loggerMock.debug).not.toHaveBeenCalled()
  })

  it('logs an expected failure at warn without a tx id', async () => {
    const failure = new SdkError('contract', 'campaign is not open')
    const thrown = await read({ operation: OPERATIONS.fetchCampaign, appId: 9n }, () => Promise.reject(failure)).catch(
      (error: unknown) => error,
    )
    assert(thrown instanceof SdkError)
    expect(thrown).toMatchObject({
      type: 'contract',
      operation: OPERATIONS.fetchCampaign.name,
      appId: 9n,
      message: 'campaign is not open',
    })
    expect(thrown.cause).toBe(failure)

    expect(loggerMock.warn).toHaveBeenCalledWith(
      'campaign.read.failed',
      expect.objectContaining({
        appId: '9',
        error: { type: 'contract', message: 'campaign is not open', name: 'SdkError' },
      }),
    )
  })

  it('returns undefined without logging when the operation has no skip event', async () => {
    const result = await read({ operation: OPERATIONS.fetchChainTimestamp, skip: 'campaign-not-found' }, () =>
      rejectRead(new SdkError('lookup', 'application 9 not found')),
    )

    expect(result).toBeUndefined()
    expect(loggerMock.debug).not.toHaveBeenCalled()
  })

  it('does not skip a different failure when a skip is configured', async () => {
    const failure = new SdkError('network', 'down')
    const thrown = await read({ operation: OPERATIONS.fetchVaultBox, skip: 'vault-box-missing' }, () => Promise.reject(failure)).catch(
      (error: unknown) => error,
    )
    assert(thrown instanceof SdkError)
    expect(thrown).toMatchObject({ type: 'network', operation: OPERATIONS.fetchVaultBox.name, message: 'down' })
    expect(loggerMock.error).toHaveBeenCalledOnce()
  })

  it('rotates to the next indexer and retries a network failure', async () => {
    const first = fakeAlgorand()
    const second = fakeAlgorand()
    setSdkSession({ algorand: first, indexerClients: [first, second], registryAppId: 0n, vaultAppId: 0n }, loggerMock)
    const seen: unknown[] = []

    const result = await read({ operation: OPERATIONS.listCampaigns }, () => {
      seen.push(getSdkConfig().algorand)
      return seen.length === 1 ? Promise.reject(new SdkError('network', 'down')) : Promise.resolve('ok')
    })

    expect(result).toBe('ok')
    expect(seen).toStrictEqual([first, second])
    expect(getSdkConfig().algorand).toBe(second)
    expect(loggerMock.error).not.toHaveBeenCalled()
  })

  it('does not rotate an algod read', async () => {
    const first = fakeAlgorand()
    const second = fakeAlgorand()
    setSdkSession({ algorand: first, indexerClients: [first, second], registryAppId: 0n, vaultAppId: 0n }, loggerMock)
    let calls = 0

    await read({ operation: OPERATIONS.fetchChainTimestamp, source: 'algod' }, () => {
      calls += 1
      return Promise.reject(new SdkError('network', 'down'))
    }).catch(() => undefined)

    expect(calls).toBe(1)
    expect(getSdkConfig().algorand).toBe(first)
  })

  it('logs the final failure after a rotated retry fails', async () => {
    const first = fakeAlgorand()
    const second = fakeAlgorand()
    setSdkSession({ algorand: first, indexerClients: [first, second], registryAppId: 0n, vaultAppId: 0n }, loggerMock)
    let calls = 0

    const thrown = await read({ operation: OPERATIONS.listCampaigns }, () => {
      calls += 1
      return Promise.reject(new SdkError('network', 'still down'))
    }).catch((error: unknown) => error)

    assert(thrown instanceof SdkError)
    expect(thrown).toMatchObject({ type: 'network', message: 'still down' })
    expect(calls).toBe(2)
    expect(loggerMock.error).toHaveBeenCalledOnce()
  })

  it('does not rotate a contract failure', async () => {
    const first = fakeAlgorand()
    const second = fakeAlgorand()
    setSdkSession({ algorand: first, indexerClients: [first, second], registryAppId: 0n, vaultAppId: 0n }, loggerMock)
    let calls = 0

    await read({ operation: OPERATIONS.listCampaigns }, () => {
      calls += 1
      return Promise.reject(new SdkError('contract', 'campaign is not open'))
    }).catch(() => undefined)

    expect(calls).toBe(1)
    expect(getSdkConfig().algorand).toBe(first)
  })

  it('logs a skipped read without an app id', () => {
    startRead(OPERATIONS.fetchCampaign).skip('not-campaign')
    expect(loggerMock.debug).toHaveBeenCalledWith('campaign.read.skipped', { reason: 'not-campaign' })
  })

  it('startRead fills the app id and duration on success', () => {
    startRead(OPERATIONS.fetchVaultBox, { appId: 9n }).success({
      boxStatus: 1,
      paidIn: '5',
      paidOut: '0',
      settledAt: '0',
    })

    expect(loggerMock.debug).toHaveBeenCalledWith(
      'vault.box',
      expect.objectContaining({ appId: '9', boxStatus: 1, paidIn: '5', paidOut: '0', settledAt: '0' }),
    )
  })

  it('startRead maps a lookup code to its skip reason', () => {
    startRead(OPERATIONS.fetchCampaign, { appId: 9n }).skip('campaign-not-indexed')
    expect(loggerMock.debug).toHaveBeenCalledWith('campaign.read.skipped', { appId: '9', reason: 'not-indexed' })
  })
})

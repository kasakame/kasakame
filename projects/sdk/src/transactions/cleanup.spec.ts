import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ClaimTree from '../claim-tree/index.js'
import { SdkError } from '../errors.js'
import { rotateIndexer } from '../runtime/config.js'
import { setSdkLogger } from '../runtime/log.js'
import { chainMocks } from '../test/chain.js'
import { configureTestSdk } from '../test/sdk.js'
import * as transactions from './index.js'
import * as fixtures from './test-fixtures.js'

vi.mock('../claim-tree/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof ClaimTree>()
  const { clearTreeCacheMock, loadTreeMock, frontierMock, pathBlobMock } = await import('./test-fixtures.js')
  return {
    ...actual,
    clearTreeCache: (...args: unknown[]) => clearTreeCacheMock(...args),
    loadTree: (...args: unknown[]) => loadTreeMock(...args),
    frontierForPledge: (...args: unknown[]) => frontierMock(...args),
    pathBlobForRefund: (...args: unknown[]) => pathBlobMock(...args),
  }
})

beforeEach(() => {
  fixtures.resetMocks()
  configureTestSdk()
  setSdkLogger(fixtures.loggerMock)
})

describe('permissionless cleanup', () => {
  it('settleOpen settles a failed campaign permissionlessly', async () => {
    await transactions.settleOpen(9n, fixtures.session)

    expect(fixtures.setSignerMock).toHaveBeenCalledWith('ADDRESS', fixtures.session.signer)
    const call = fixtures.sendSettleOpenMock.mock.calls[0]?.[0]
    expect(call).toMatchObject({ args: { app: 9n }, sender: fixtures.session.address, appReferences: [9n] })
    expect(call?.boxReferences).toHaveLength(1)
    expect(chainMocks.indexerHealth).toHaveBeenCalledOnce()
    expect(fixtures.loggerMock.debug).toHaveBeenCalledWith('vault.settle-open.requested', {
      appId: '9',
      sender: 'ADDRESS',
      minFee: '1000',
      extraFee: '0',
    })
  })

  it('releaseClaimed releases a claimed box permissionlessly', async () => {
    await transactions.releaseClaimed(9n, fixtures.session)

    expect(fixtures.setSignerMock).toHaveBeenCalledWith('ADDRESS', fixtures.session.signer)
    const call = fixtures.sendReleaseClaimedMock.mock.calls[0]?.[0]
    expect(call).toMatchObject({ args: { app: 9n } })
    expect(call?.boxReferences).toHaveLength(1)
    expect(chainMocks.indexerHealth).toHaveBeenCalledOnce()
    expect(fixtures.loggerMock.debug).toHaveBeenCalledWith('vault.release-claimed.requested', {
      appId: '9',
      sender: 'ADDRESS',
      minFee: '1000',
      extraFee: '0',
    })
  })

  it('finalize funds the residual inner payment', async () => {
    fixtures.campaignBoxValueMock.mockResolvedValue(fixtures.vaultBox(500n, 200n))

    await transactions.finalize(9n, fixtures.session)

    expect(fixtures.setSignerMock).toHaveBeenCalledWith('ADDRESS', fixtures.session.signer)
    const call = fixtures.sendFinalizeMock.mock.calls[0]?.[0]
    expect(call).toMatchObject({ extraFee: { amountInMicroAlgo: 1_000n } })
    expect(chainMocks.indexerHealth).toHaveBeenCalledOnce()
    expect(fixtures.loggerMock.debug).toHaveBeenCalledWith('vault.finalize.requested', {
      appId: '9',
      sender: 'ADDRESS',
      minFee: '1000',
      extraFee: '1000',
    })
    const confirmed = fixtures.loggerMock.info.mock.calls.find(([event]) => event === 'vault.finalize.confirmed')?.[1]
    expect(confirmed).toMatchObject({ appId: '9', sender: 'ADDRESS', amount: '300' })
    expect(confirmed?.durationMs).toStrictEqual(expect.any(Number))
  })

  it('finalize skips the inner fee when the box is fully paid out', async () => {
    fixtures.campaignBoxValueMock.mockResolvedValue(fixtures.vaultBox(500n, 500n))

    await transactions.finalize(9n, fixtures.session)

    const call = fixtures.sendFinalizeMock.mock.calls[0]?.[0]
    expect(call).toMatchObject({ extraFee: { amountInMicroAlgo: 0n } })
  })

  it('finalize skips the inner fee when the box is missing', async () => {
    fixtures.campaignBoxValueMock.mockRejectedValue(new Error('box not found'))

    await transactions.finalize(9n, fixtures.session)

    const call = fixtures.sendFinalizeMock.mock.calls[0]?.[0]
    expect(call).toMatchObject({ extraFee: { amountInMicroAlgo: 0n } })
  })

  it('finalize binds the signer and vault client to the rotated client after the box lookup', async () => {
    const { first, second } = fixtures.configureTwoClientSdk()
    const firstSigner = vi.spyOn(first.account, 'setSigner')
    const secondSigner = vi.spyOn(second.account, 'setSigner')
    fixtures.campaignBoxValueMock.mockImplementationOnce(() => {
      rotateIndexer()
      return Promise.resolve(fixtures.vaultBox(500n, 200n))
    })

    await transactions.finalize(9n, fixtures.session)

    expect(firstSigner).not.toHaveBeenCalled()
    expect(secondSigner).toHaveBeenCalledWith('ADDRESS', fixtures.session.signer)
    expect(fixtures.vaultClientAlgorandMock).toHaveBeenLastCalledWith(second)
  })

  it('finalize propagates a non-404 box read error and logs the write failure', async () => {
    fixtures.campaignBoxValueMock.mockRejectedValue(new Error('timeout'))

    await expect(transactions.finalize(9n, fixtures.session)).rejects.toThrow('timeout')
    expect(fixtures.sendFinalizeMock).not.toHaveBeenCalled()
    expect(fixtures.loggerMock.error).toHaveBeenCalledWith('vault.finalize.failed', {
      appId: '9',
      error: { type: 'network', code: 'timeout', message: 'timeout', name: 'SdkError' },
    })
  })

  it('finalize rejects a malformed box without sending and logs the write failure', async () => {
    fixtures.campaignBoxValueMock.mockResolvedValue(new Uint8Array(3))

    const failure = await transactions.finalize(9n, fixtures.session).catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(SdkError)
    expect(failure).toMatchObject({ type: 'state', code: 'invalid-box', operation: 'fetchVaultBox', appId: 9n })
    expect(fixtures.sendFinalizeMock).not.toHaveBeenCalled()
    expect(fixtures.loggerMock.error).toHaveBeenCalledWith('vault.finalize.failed', {
      appId: '9',
      error: {
        type: 'state',
        code: 'invalid-box',
        message: 'vault box for campaign 9 has 3 bytes, expected 65',
        name: 'SdkError',
      },
    })
  })

  it('surfaces a cleanup rejection without waiting for the indexer', async () => {
    fixtures.sendFinalizeMock.mockRejectedValueOnce(new Error('refund window still open'))

    await expect(transactions.finalize(9n, fixtures.session)).rejects.toThrow('refund window still open')
    expect(chainMocks.indexerHealth).not.toHaveBeenCalled()
    expect(fixtures.loggerMock.warn).toHaveBeenCalledWith('vault.finalize.failed', {
      appId: '9',
      error: {
        type: 'contract',
        code: 'refund-window-still-open',
        message: 'refund window still open',
        name: 'SdkError',
      },
    })
  })
})

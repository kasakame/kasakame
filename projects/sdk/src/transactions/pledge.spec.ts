import assert from 'node:assert/strict'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as ClaimTree from '../claim-tree/index.js'
import { SdkError } from '../errors.js'
import { rotateIndexer } from '../runtime/config.js'
import { setSdkLogger } from '../runtime/log.js'
import { chainMocks } from '../test/chain.js'
import { configureTestSdk, resetTestSdk } from '../test/sdk.js'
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

describe('pledge and cancel', () => {
  it('pledge submits one atomic [pay, pledge, credit] group with a fresh frontier', async () => {
    await transactions.pledge(9n, fixtures.session, 1_000_000n)

    expect(fixtures.setSignerMock).toHaveBeenCalledWith('ADDRESS', fixtures.session.signer)
    expect(fixtures.loadTreeMock).toHaveBeenCalledOnce()
    expect(fixtures.frontierMock).toHaveBeenCalledOnce()
    expect(fixtures.paramsPledgeMock).toHaveBeenCalledOnce()
    expect(fixtures.paramsCreditMock).toHaveBeenCalledOnce()
    // Two app calls in one group (the payment rides along as the transactions.pledge's txn arg).
    expect(fixtures.composerAddMock).toHaveBeenCalledTimes(2)
    expect(fixtures.composerSendMock).toHaveBeenCalledOnce()
    const attempt = fixtures.loggerMock.debug.mock.calls.find(([event]) => event === 'pledge.requested')?.[1]
    expect(attempt).toMatchObject({
      appId: '9',
      sender: 'ADDRESS',
      position: 4,
      amount: '1000000',
      minFee: '1000',
    })
    expect(attempt?.extraFee).toStrictEqual(expect.any(String))
    // Once before building proofs (fresh tree on the first attempt), once after for UI refresh.
    expect(chainMocks.indexerHealth).toHaveBeenCalledTimes(2)
  })

  it('pledge keeps a confirmed write successful when the post-send indexer wait fails', async () => {
    chainMocks.algodStatus.mockResolvedValueOnce({ lastRound: 5n }).mockRejectedValueOnce(new Error('algod unreachable'))

    const result = await transactions.pledge(9n, fixtures.session, 1_000_000n)
    expect(result).toStrictEqual({ txIds: ['GROUP'], confirmedRound: 99n, position: 4, amount: 1_000_000n })
    expect(fixtures.composerSendMock).toHaveBeenCalledOnce()
    expect(chainMocks.algodStatus).toHaveBeenCalledTimes(2)
    const confirmed = fixtures.loggerMock.info.mock.calls.find(([event]) => event === 'pledge.confirmed')?.[1]
    expect(confirmed).toMatchObject({
      appId: '9',
      sender: 'ADDRESS',
      txIds: ['GROUP'],
      confirmedRound: '99',
      position: 4,
      amount: '1000000',
    })
    expect(confirmed?.durationMs).toStrictEqual(expect.any(Number))
  })

  it('logs a write confirmation without a round when the node omits it', async () => {
    fixtures.composerSendMock.mockResolvedValueOnce({ txIds: ['GROUP'] })

    await transactions.pledge(9n, fixtures.session, 1_000_000n)

    const confirmed = fixtures.loggerMock.info.mock.calls.find(([event]) => event === 'pledge.confirmed')?.[1]
    expect(confirmed).toMatchObject({
      appId: '9',
      sender: 'ADDRESS',
      txIds: ['GROUP'],
      position: 4,
      amount: '1000000',
    })
    expect(confirmed?.confirmedRound).toBeUndefined()
    expect(confirmed?.durationMs).toStrictEqual(expect.any(Number))
  })

  it('pledge forwards the amount to the contract without SDK preflight', async () => {
    await transactions.pledge(9n, fixtures.session, 0n)
    expect(fixtures.loadTreeMock).toHaveBeenCalledOnce()
    expect(fixtures.paramsPledgeMock).toHaveBeenCalledOnce()
  })

  it('pledgeGroup returns the built transactions without a group id and without sending', async () => {
    const built = [{ txn: { group: new Uint8Array(32) }, signer: 'signer' }]
    fixtures.composerBuildMock.mockResolvedValue({ transactions: built })

    const group = await transactions.pledgeGroup(9n, fixtures.session, 1_000_000n)
    expect(group).toBe(built)
    expect(built[0]?.txn.group).toBeUndefined()
    expect(fixtures.composerAddMock).toHaveBeenCalledTimes(2)
    expect(fixtures.composerBuildMock).toHaveBeenCalledOnce()
    expect(fixtures.composerSendMock).not.toHaveBeenCalled()
    expect(fixtures.setSignerMock).toHaveBeenCalledWith('ADDRESS', fixtures.session.signer)
    expect(fixtures.loggerMock.debug).toHaveBeenCalledWith('pledge.prepared', {
      appId: '9',
      txCount: 1,
    })
  })

  it('pledgeGroup throws a typed failure when the session is not configured', async () => {
    resetTestSdk()

    const failure = await transactions.pledgeGroup(9n, fixtures.session, 1_000_000n).catch((error: unknown) => error)

    expect(failure).toMatchObject({ type: 'validation', code: 'sdk-not-configured', operation: 'pledge', appId: 9n })
  })

  it('resolves an unconfigured Registry from the vault for credit and its box reference', async () => {
    configureTestSdk({ registryAppId: 0n })
    fixtures.vaultRegistryMock.mockResolvedValue(1_001n)

    await transactions.pledgeGroup(9n, fixtures.session, 1_000_000n)

    const call: unknown = fixtures.paramsCreditMock.mock.calls[0]?.[0]
    assert(call !== null && typeof call === 'object')
    const { appReferences, boxReferences } = call as { appReferences?: unknown; boxReferences?: unknown }
    expect(appReferences).toStrictEqual([1_001n])
    assert(Array.isArray(boxReferences))
    const appIds = boxReferences.map((reference: unknown) => {
      assert(reference !== null && typeof reference === 'object' && 'appId' in reference && 'name' in reference)
      assert(reference.name instanceof Uint8Array)
      return reference.appId
    })
    expect(appIds).toStrictEqual([2_002n, 1_001n])
  })

  it('propagates a missing vault Registry while resolving pledge config', async () => {
    configureTestSdk({ registryAppId: 0n })
    fixtures.vaultRegistryMock.mockResolvedValue(undefined)

    const error = await transactions.pledgeGroup(9n, fixtures.session, 1_000_000n).catch((caught: unknown) => caught)
    expect(error).toMatchObject({ type: 'state', code: 'missing-registry', operation: 'fetchVaultConfig' })
  })

  it('rejects a pledge when neither the session nor the vault configures a Registry', async () => {
    configureTestSdk({ registryAppId: 0n })
    fixtures.vaultRegistryMock.mockResolvedValue(0n)

    const error = await transactions.pledgeGroup(9n, fixtures.session, 1_000_000n).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(SdkError)
    expect(error).toMatchObject({ type: 'state', code: 'missing-registry', operation: 'pledge', appId: 9n })
  })

  it('scales the pledge fee with the tree size', async () => {
    fixtures.loadTreeMock.mockResolvedValue({ leaves: Array.from({ length: 15 }, () => new Uint8Array(32)), raised: 0n })
    await transactions.pledgeGroup(9n, fixtures.session, 1_000_000n)

    const call = fixtures.paramsPledgeMock.mock.calls[0]?.[0]
    expect(call).toMatchObject({ extraFee: { amountInMicroAlgo: 1_000n } })
  })

  it('pledgeGroup classifies and logs buildPledgeGroup failures', async () => {
    fixtures.loadTreeMock.mockRejectedValueOnce(new Error('boom'))

    const error = await transactions.pledgeGroup(9n, fixtures.session, 1_000_000n).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(SdkError)
    expect(error).toMatchObject({ type: 'unknown', operation: 'pledge', appId: 9n })
    expect(fixtures.loggerMock.error).toHaveBeenCalledWith('pledge.failed', {
      appId: '9',
      error: { type: 'unknown', message: 'boom', name: 'SdkError' },
    })
  })

  it('pledgeGroup classifies and logs composer build failures', async () => {
    fixtures.composerBuildMock.mockRejectedValueOnce(new Error('build failed'))

    const error = await transactions.pledgeGroup(9n, fixtures.session, 1_000_000n).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(SdkError)
    expect(error).toMatchObject({ type: 'unknown', operation: 'pledge', appId: 9n, message: 'build failed' })
    expect(fixtures.loggerMock.error).toHaveBeenCalledWith('pledge.failed', {
      appId: '9',
      error: { type: 'unknown', message: 'build failed', name: 'SdkError' },
    })
  })

  it('pledgeGroup binds the signer, clients, and composer to the rotated client after reads', async () => {
    const { first, second } = fixtures.configureTwoClientSdk()
    const firstSigner = vi.spyOn(first.account, 'setSigner')
    const secondSigner = vi.spyOn(second.account, 'setSigner')
    const firstGroup = vi.spyOn(first.send, 'newGroup')
    const secondGroup = vi.spyOn(second.send, 'newGroup')
    fixtures.loadTreeMock.mockImplementationOnce(() => {
      rotateIndexer()
      return Promise.resolve({ leaves: Array.from({ length: 4 }, () => new Uint8Array(32)), raised: 0n })
    })

    await transactions.pledgeGroup(9n, fixtures.session, 1_000_000n)

    expect(firstSigner).not.toHaveBeenCalled()
    expect(secondSigner).toHaveBeenCalledWith('ADDRESS', fixtures.session.signer)
    expect(fixtures.campaignClientAlgorandMock).toHaveBeenCalledWith(second)
    expect(fixtures.vaultClientAlgorandMock).toHaveBeenCalledWith(second)
    expect(firstGroup).not.toHaveBeenCalled()
    expect(secondGroup).toHaveBeenCalledOnce()
  })

  it('rejects a pledge at the maximum tree size', async () => {
    fixtures.loadTreeMock.mockResolvedValue({ leaves: { length: Number(ClaimTree.MAX_TREE_SIZE) }, raised: 0n })
    const error = await transactions.pledgeGroup(9n, fixtures.session, 1_000_000n).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(SdkError)
    expect(error).toMatchObject({ type: 'contract', code: 'campaign-reached-maximum-size', operation: 'pledge', appId: 9n })
    assert(error instanceof Error)
    expect(error.message).toContain('maximum size')
  })

  it('pledge retries once on a stale frontier, then throws', async () => {
    fixtures.composerSendMock.mockRejectedValueOnce(new Error('stale or forged frontier')).mockResolvedValueOnce({})
    await transactions.pledge(9n, fixtures.session, 1_000_000n)
    expect(fixtures.loadTreeMock).toHaveBeenCalledTimes(2)
    expect(fixtures.loggerMock.debug).toHaveBeenCalledWith('pledge.proof-retry', {
      appId: '9',
      amount: '1000000',
      message: 'stale or forged frontier',
    })

    fixtures.composerSendMock
      .mockRejectedValueOnce(new Error('stale or forged frontier'))
      .mockRejectedValueOnce(new Error('stale or forged frontier'))
    await expect(transactions.pledge(9n, fixtures.session, 1_000_000n)).rejects.toThrow('stale or forged frontier')
    expect(fixtures.loggerMock.warn).toHaveBeenCalledWith('pledge.failed', {
      appId: '9',
      error: {
        type: 'contract',
        code: 'stale-or-forged-frontier',
        message: 'stale or forged frontier',
        name: 'SdkError',
      },
    })

    fixtures.composerSendMock.mockRejectedValueOnce(new Error('boom'))
    await expect(transactions.pledge(9n, fixtures.session, 1_000_000n)).rejects.toThrow('boom')
  })

  it('scales extra fees with the runtime minimum fee', async () => {
    fixtures.getSuggestedParamsMock.mockResolvedValue({ minFee: 1_200n })

    await transactions.claim(9n, fixtures.session)
    expect(fixtures.sendClaimMock.mock.calls[0]?.[0]).toMatchObject({ extraFee: { amountInMicroAlgo: 2_400n } })

    await transactions.deleteCampaign(9n, fixtures.session)
    expect(fixtures.paramsUnregisterMock.mock.calls[0]?.[0]).toMatchObject({ extraFee: { amountInMicroAlgo: 1_200n } })
    expect(fixtures.paramsPledgeMock.mock.calls[0]?.[0]).toMatchObject({ extraFee: { amountInMicroAlgo: 2_400n } })
  })

  it('cancelPledge spends one leaf with a fresh path', async () => {
    await transactions.cancelPledge(9n, fixtures.session, { position: 2, amount: 1_000_000n, txidHex: 'ab'.repeat(32) })

    expect(fixtures.setSignerMock).toHaveBeenCalledWith('ADDRESS', fixtures.session.signer)
    expect(fixtures.pathBlobMock).toHaveBeenCalledOnce()
    expect(fixtures.sendCancelPledgeMock).toHaveBeenCalledOnce()
    const call = fixtures.sendCancelPledgeMock.mock.calls[0]?.[0]
    expect(call).toMatchObject({ args: { k: 2, amount: 1_000_000n }, extraFee: { amountInMicroAlgo: 4_000n } })
    expect(call?.boxReferences).toHaveLength(1)
    expect(chainMocks.indexerHealth).toHaveBeenCalled()
    expect(fixtures.loggerMock.debug).toHaveBeenCalledWith('pledge.cancel.requested', {
      appId: '9',
      sender: 'ADDRESS',
      position: 2,
      amount: '1000000',
      minFee: '1000',
      extraFee: '4000',
    })
  })

  it('cancelPledge registers the signer and client on the rotated client after reads', async () => {
    const { first, second } = fixtures.configureTwoClientSdk()
    const firstSigner = vi.spyOn(first.account, 'setSigner')
    const secondSigner = vi.spyOn(second.account, 'setSigner')
    fixtures.loadTreeMock.mockImplementationOnce(() => {
      rotateIndexer()
      return Promise.resolve({ leaves: Array.from({ length: 4 }, () => new Uint8Array(32)), raised: 0n })
    })

    await transactions.cancelPledge(9n, fixtures.session, { position: 2, amount: 1_000_000n, txidHex: 'ab'.repeat(32) })

    expect(firstSigner).not.toHaveBeenCalled()
    expect(secondSigner).toHaveBeenCalledWith('ADDRESS', fixtures.session.signer)
    expect(fixtures.campaignClientAlgorandMock).toHaveBeenCalledWith(second)
    expect(fixtures.sendCancelPledgeMock).toHaveBeenCalledOnce()
  })

  it('cancelPledge logs and throws a final failure', async () => {
    fixtures.sendCancelPledgeMock.mockRejectedValueOnce(new Error('pledging is closed'))

    await expect(
      transactions.cancelPledge(9n, fixtures.session, { position: 2, amount: 1_000_000n, txidHex: 'ab'.repeat(32) }),
    ).rejects.toThrow('pledging is closed')
    expect(fixtures.loggerMock.warn).toHaveBeenCalledWith('pledge.cancel.failed', {
      appId: '9',
      error: {
        type: 'contract',
        code: 'pledging-is-closed',
        message: 'pledging is closed',
        name: 'SdkError',
      },
    })
  })
})

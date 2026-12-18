import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SdkError } from '../errors.js'
import { getSdkConfig, setSdkSession } from '../runtime/config.js'
import { setSdkLogger } from '../runtime/log.js'
import { chainMocks, fakeAlgorand, resetChainMocks } from '../test/chain.js'
import { loggerMock } from '../test/logger.js'
import { configureTestSdk, resetTestSdk } from '../test/sdk.js'
import { waitForIndexerCatchUp, waitForIndexerCatchUpBestEffort, waitForIndexerRound } from './indexer.js'

describe('indexer waiters', () => {
  beforeEach(() => {
    resetChainMocks()
    configureTestSdk()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('waits for the indexer to reach the chain tip', async () => {
    chainMocks.algodStatus.mockResolvedValue({ lastRound: 5n })
    chainMocks.indexerHealth.mockResolvedValue({ round: 10n })
    await expect(waitForIndexerCatchUp(10_000, 250)).resolves.toBeUndefined()
  })

  it('classifies algod status failures in waitForIndexerCatchUp as SdkError', async () => {
    chainMocks.algodStatus.mockRejectedValueOnce(new Error('fetch failed'))

    const failure = await waitForIndexerCatchUp().catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(SdkError)
    expect(failure).toMatchObject({ type: 'network', code: 'unreachable', message: 'fetch failed' })
  })

  it('rejects waitForIndexerCatchUp with sdk-not-configured when unconfigured', async () => {
    resetTestSdk()

    const failure = await waitForIndexerCatchUp().catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(SdkError)
    expect(failure).toMatchObject({ type: 'validation', code: 'sdk-not-configured' })
  })

  it('swallows a post-write catch-up failure', async () => {
    const { warn } = loggerMock
    setSdkLogger(loggerMock)
    chainMocks.algodStatus.mockRejectedValueOnce(new Error('algod unreachable'))

    await expect(waitForIndexerCatchUpBestEffort()).resolves.toBeUndefined()
    expect(chainMocks.algodStatus).toHaveBeenCalledOnce()
    expect(warn).toHaveBeenCalledWith('indexer.wait-failed', { message: 'algod unreachable' })
  })

  it('stringifies a non-Error post-write catch-up failure', async () => {
    const { warn } = loggerMock
    setSdkLogger(loggerMock)
    chainMocks.algodStatus.mockRejectedValueOnce('offline')

    await expect(waitForIndexerCatchUpBestEffort()).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledWith('indexer.wait-failed', { message: 'offline' })
  })
})

describe('waitForIndexerRound', () => {
  beforeEach(() => {
    resetChainMocks()
    configureTestSdk()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('fails fast with sdk-not-configured when the SDK is unconfigured', async () => {
    resetTestSdk()

    const failure = await waitForIndexerRound(5n).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(SdkError)
    expect(failure).toMatchObject({ type: 'validation', code: 'sdk-not-configured' })
    expect(chainMocks.indexerHealth).not.toHaveBeenCalled()
  })

  it('resolves immediately when the indexer is already past the round', async () => {
    const { debug } = loggerMock
    setSdkLogger(loggerMock)
    chainMocks.indexerHealth.mockResolvedValue({ round: 10n })

    await expect(waitForIndexerRound(5n)).resolves.toBeUndefined()
    expect(debug).toHaveBeenCalledWith('indexer.wait.start', { round: '5', timeoutMs: 10_000 })
    const caughtUp = debug.mock.calls.find(([event]) => event === 'indexer.wait.caught-up')?.[1]
    expect(caughtUp).toMatchObject({ round: '5', indexedRound: '10' })
    expect(caughtUp?.waitedMs).toStrictEqual(expect.any(Number))
  })

  it('rotates to a healthy endpoint when the active indexer health check fails', async () => {
    const first = fakeAlgorand()
    const second = fakeAlgorand({
      indexer: { makeHealthCheck: () => ({ do: () => Promise.resolve({ round: 10n }) }) },
    })
    setSdkSession({ algorand: first, indexerClients: [first, second], registryAppId: 0n, vaultAppId: 0n }, loggerMock)
    chainMocks.indexerHealth.mockRejectedValueOnce(Object.assign(new Error('service unavailable'), { status: 503 }))

    const waiting = waitForIndexerRound(5n, 10_000, 250)
    await vi.advanceTimersByTimeAsync(250)
    await expect(waiting).resolves.toBeUndefined()

    expect(getSdkConfig().algorand).toBe(second)
  })

  it('rotates when a health check fails with a plain request abort', async () => {
    const first = fakeAlgorand({
      indexer: { makeHealthCheck: () => ({ do: () => Promise.reject(new Error('Request aborted')) }) },
    })
    const second = fakeAlgorand({
      indexer: { makeHealthCheck: () => ({ do: () => Promise.resolve({ round: 10n }) }) },
    })
    setSdkSession({ algorand: first, indexerClients: [first, second], registryAppId: 0n, vaultAppId: 0n }, loggerMock)

    const waiting = waitForIndexerRound(5n, 10_000, 250)
    await vi.advanceTimersByTimeAsync(250)
    await expect(waiting).resolves.toBeUndefined()

    expect(getSdkConfig().algorand).toBe(second)
  })

  it('polls until the indexer catches up to the round without per-poll debug', async () => {
    const { debug } = loggerMock
    setSdkLogger(loggerMock)
    const rounds = [3n, 6n, 9n]
    chainMocks.indexerHealth.mockImplementation(() => Promise.resolve({ round: rounds.shift() ?? 9n }))

    let resolved = false
    const promise = waitForIndexerRound(8n, 10_000, 250).then(() => {
      resolved = true
    })

    await vi.advanceTimersByTimeAsync(250)
    await vi.advanceTimersByTimeAsync(250)
    await vi.advanceTimersByTimeAsync(250)
    await promise

    expect(resolved).toBe(true)
    expect(chainMocks.indexerHealth).toHaveBeenCalledTimes(3)
    expect(debug).toHaveBeenCalledTimes(2)
  })

  it('gives up after the timeout with the last indexed round', async () => {
    const { debug } = loggerMock
    const { warn } = loggerMock
    setSdkLogger(loggerMock)
    chainMocks.indexerHealth.mockResolvedValue({ round: 1n })

    let resolved = false
    const promise = waitForIndexerRound(8n, 1_000, 250).then(() => {
      resolved = true
    })

    await vi.advanceTimersByTimeAsync(1_000)
    await promise

    expect(resolved).toBe(true)
    expect(debug).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith('indexer.timeout', {
      round: '8',
      lastIndexedRound: '1',
      timeoutMs: 1_000,
      attempts: 4,
    })
  })

  it('times out with the last health error', async () => {
    const { debug } = loggerMock
    const { warn } = loggerMock
    setSdkLogger(loggerMock)
    chainMocks.indexerHealth.mockRejectedValue(new Error('unreachable'))

    let resolved = false
    const promise = waitForIndexerRound(8n, 1_000, 250).then(() => {
      resolved = true
    })

    await vi.advanceTimersByTimeAsync(1_000)
    await promise

    expect(resolved).toBe(true)
    expect(debug).toHaveBeenCalledWith('indexer.health-failed', { attempt: 1, message: 'unreachable' })
    expect(warn).toHaveBeenCalledWith('indexer.timeout', {
      round: '8',
      timeoutMs: 1_000,
      attempts: 4,
      message: 'unreachable',
    })
  })

  it('stringifies a non-Error health-check failure', async () => {
    const { debug } = loggerMock
    setSdkLogger(loggerMock)
    chainMocks.indexerHealth.mockRejectedValueOnce('offline').mockResolvedValueOnce({ round: 10n })

    const promise = waitForIndexerRound(8n, 10_000, 250)
    await vi.advanceTimersByTimeAsync(250)
    await vi.advanceTimersByTimeAsync(250)
    await promise

    expect(debug).toHaveBeenCalledWith('indexer.health-failed', { attempt: 1, message: 'offline' })
  })

  it('keeps polling when the health check is temporarily unreachable', async () => {
    const { debug } = loggerMock
    setSdkLogger(loggerMock)
    chainMocks.indexerHealth.mockRejectedValueOnce(new Error('unreachable')).mockResolvedValueOnce({ round: 10n })

    let resolved = false
    const promise = waitForIndexerRound(8n, 10_000, 250).then(() => {
      resolved = true
    })

    await vi.advanceTimersByTimeAsync(250)
    await vi.advanceTimersByTimeAsync(250)
    await promise

    expect(resolved).toBe(true)
    expect(chainMocks.indexerHealth).toHaveBeenCalledTimes(2)
    expect(debug).toHaveBeenCalledWith('indexer.health-failed', { attempt: 1, message: 'unreachable' })
    expect(debug).toHaveBeenCalledWith('indexer.wait.caught-up', expect.objectContaining({ indexedRound: '10' }))
  })
})

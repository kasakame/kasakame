import type { AlgorandClient } from '@algorandfoundation/algokit-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchChainTimestamp } from './clock.js'
import { configureSdk, getSdkConfig } from './config.js'
import { waitForIndexerCatchUp, waitForIndexerCatchUpBestEffort, waitForIndexerRound } from './indexer.js'
import type { SdkLogger } from './log.js'
import { sdkLogger, setSdkLogger } from './log.js'
import { SPECS_VERSION } from './specs-version.js'

const algodStatus = vi.fn<(...args: unknown[]) => unknown>()
const algodBlock = vi.fn<(...args: unknown[]) => unknown>()
const healthCheck = vi.fn<(...args: unknown[]) => unknown>()

function fakeAlgorand(): AlgorandClient {
  // eslint-disable-next-line no-restricted-syntax, @typescript-eslint/no-unsafe-type-assertion -- partial fake for the runtime clock; only algod status and block are used.
  return {
    client: {
      algod: {
        status: () => ({ do: algodStatus }),
        block: (round: bigint) => ({ headerOnly: (headerOnly: boolean) => ({ do: () => algodBlock(round, headerOnly) }) }),
      },
      indexer: { makeHealthCheck: () => ({ do: healthCheck }) },
    },
  } as unknown as AlgorandClient
}

describe('configureSdk', () => {
  it('requires configuration before use', async () => {
    vi.resetModules()
    const fresh = await import('./config.js')
    const { SdkError: FreshSdkError } = await import('./sdk-error.js')
    let failure: unknown
    try {
      fresh.getSdkConfig()
    } catch (error: unknown) {
      failure = error
    }

    expect(failure).toBeInstanceOf(FreshSdkError)
    expect(failure).toMatchObject({ type: 'validation', message: 'SDK not configured: call configureSdk() first' })
  })

  it('stores the session and logs the configuration', () => {
    const algorand = fakeAlgorand()
    const info = vi.fn<SdkLogger['info']>()
    configureSdk(
      { algorand, registryAppId: 1001n, vaultAppId: 2002n },
      {
        debug: vi.fn<SdkLogger['debug']>(),
        info,
        warn: vi.fn<SdkLogger['warn']>(),
        error: vi.fn<SdkLogger['error']>(),
      },
    )
    expect(getSdkConfig().algorand).toBe(algorand)
    expect(getSdkConfig().registryAppId).toStrictEqual(1001n)
    expect(getSdkConfig().vaultAppId).toStrictEqual(2002n)
    expect(info).toHaveBeenCalledWith('sdk.configured', {
      registryAppId: '1001',
      vaultAppId: '2002',
      specsVersion: SPECS_VERSION,
    })
  })

  it('installs the structured logger and resets it when omitted', () => {
    const logger = {
      debug: vi.fn<SdkLogger['debug']>(),
      info: vi.fn<SdkLogger['info']>(),
      warn: vi.fn<SdkLogger['warn']>(),
      error: vi.fn<SdkLogger['error']>(),
    }
    configureSdk({ algorand: fakeAlgorand(), registryAppId: 1001n, vaultAppId: 2002n }, logger)
    sdkLogger().info('configured', { a: 1 })
    expect(logger.info).toHaveBeenCalledWith('configured', { a: 1 })

    configureSdk({ algorand: fakeAlgorand(), registryAppId: 1001n, vaultAppId: 2002n })
    sdkLogger().info('reset', { a: 2 })
    expect(logger.info).not.toHaveBeenCalledWith('reset', { a: 2 })
  })
})

describe('chain plumbing', () => {
  beforeEach(() => {
    configureSdk({ algorand: fakeAlgorand(), registryAppId: 1001n, vaultAppId: 2002n })
    algodStatus.mockReset()
    algodBlock.mockReset()
    healthCheck.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    setSdkLogger(undefined)
  })

  it('reads the latest block header timestamp and logs it', async () => {
    const debug = vi.fn<SdkLogger['debug']>()
    setSdkLogger({
      debug,
      info: vi.fn<SdkLogger['info']>(),
      warn: vi.fn<SdkLogger['warn']>(),
      error: vi.fn<SdkLogger['error']>(),
    })
    algodStatus.mockResolvedValue({ lastRound: 42n })
    algodBlock.mockResolvedValue({ block: { header: { timestamp: 123n } } })

    expect(await fetchChainTimestamp()).toStrictEqual(123n)
    expect(algodBlock).toHaveBeenCalledWith(42n, true)
    const call = debug.mock.calls.find(([event]) => event === 'chain.timestamp')?.[1]
    expect(call).toMatchObject({ round: '42', timestamp: '123' })
    expect(call?.durationMs).toStrictEqual(expect.any(Number))
  })

  it('waits for the indexer to reach the chain tip', async () => {
    algodStatus.mockResolvedValue({ lastRound: 5n })
    healthCheck.mockResolvedValue({ round: 10n })
    await expect(waitForIndexerCatchUp(10_000, 250)).resolves.toBeUndefined()
  })

  it('swallows a post-write catch-up failure', async () => {
    const warn = vi.fn<SdkLogger['warn']>()
    setSdkLogger({
      debug: vi.fn<SdkLogger['debug']>(),
      info: vi.fn<SdkLogger['info']>(),
      warn,
      error: vi.fn<SdkLogger['error']>(),
    })
    algodStatus.mockRejectedValueOnce(new Error('algod unreachable'))

    await expect(waitForIndexerCatchUpBestEffort()).resolves.toBeUndefined()
    expect(algodStatus).toHaveBeenCalledOnce()
    expect(warn).toHaveBeenCalledWith('indexer.wait-failed', { message: 'algod unreachable' })
  })

  it('stringifies a non-Error post-write catch-up failure', async () => {
    const warn = vi.fn<SdkLogger['warn']>()
    setSdkLogger({
      debug: vi.fn<SdkLogger['debug']>(),
      info: vi.fn<SdkLogger['info']>(),
      warn,
      error: vi.fn<SdkLogger['error']>(),
    })
    algodStatus.mockRejectedValueOnce('offline')

    await expect(waitForIndexerCatchUpBestEffort()).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledWith('indexer.wait-failed', { message: 'offline' })
  })
})

describe('waitForIndexerRound', () => {
  beforeEach(() => {
    configureSdk({ algorand: fakeAlgorand(), registryAppId: 1001n, vaultAppId: 2002n })
    healthCheck.mockReset()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    setSdkLogger(undefined)
  })

  it('resolves immediately when the indexer is already past the round', async () => {
    const debug = vi.fn<SdkLogger['debug']>()
    setSdkLogger({
      debug,
      info: vi.fn<SdkLogger['info']>(),
      warn: vi.fn<SdkLogger['warn']>(),
      error: vi.fn<SdkLogger['error']>(),
    })
    healthCheck.mockResolvedValue({ round: 10n })

    await expect(waitForIndexerRound(5n)).resolves.toBeUndefined()
    expect(debug).toHaveBeenCalledWith('indexer.wait.start', { round: '5', timeoutMs: 10_000 })
    const caughtUp = debug.mock.calls.find(([event]) => event === 'indexer.wait.caught-up')?.[1]
    expect(caughtUp).toMatchObject({ round: '5', indexedRound: '10' })
    expect(caughtUp?.waitedMs).toStrictEqual(expect.any(Number))
  })

  it('polls until the indexer catches up to the round without per-poll debug', async () => {
    const debug = vi.fn<SdkLogger['debug']>()
    setSdkLogger({
      debug,
      info: vi.fn<SdkLogger['info']>(),
      warn: vi.fn<SdkLogger['warn']>(),
      error: vi.fn<SdkLogger['error']>(),
    })
    const rounds = [3n, 6n, 9n]
    healthCheck.mockImplementation(() => Promise.resolve({ round: rounds.shift() ?? 9n }))

    let resolved = false
    const promise = waitForIndexerRound(8n, 10_000, 250).then(() => {
      resolved = true
    })

    await vi.advanceTimersByTimeAsync(250)
    await vi.advanceTimersByTimeAsync(250)
    await vi.advanceTimersByTimeAsync(250)
    await promise

    expect(resolved).toBe(true)
    expect(healthCheck).toHaveBeenCalledTimes(3)
    expect(debug).toHaveBeenCalledTimes(2)
  })

  it('gives up after the timeout with the last indexed round', async () => {
    const debug = vi.fn<SdkLogger['debug']>()
    const warn = vi.fn<SdkLogger['warn']>()
    setSdkLogger({
      debug,
      info: vi.fn<SdkLogger['info']>(),
      warn,
      error: vi.fn<SdkLogger['error']>(),
    })
    healthCheck.mockResolvedValue({ round: 1n })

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
    const debug = vi.fn<SdkLogger['debug']>()
    const warn = vi.fn<SdkLogger['warn']>()
    setSdkLogger({
      debug,
      info: vi.fn<SdkLogger['info']>(),
      warn,
      error: vi.fn<SdkLogger['error']>(),
    })
    healthCheck.mockRejectedValue(new Error('unreachable'))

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
    const debug = vi.fn<SdkLogger['debug']>()
    setSdkLogger({
      debug,
      info: vi.fn<SdkLogger['info']>(),
      warn: vi.fn<SdkLogger['warn']>(),
      error: vi.fn<SdkLogger['error']>(),
    })
    healthCheck.mockRejectedValueOnce('offline').mockResolvedValueOnce({ round: 10n })

    const promise = waitForIndexerRound(8n, 10_000, 250)
    await vi.advanceTimersByTimeAsync(250)
    await vi.advanceTimersByTimeAsync(250)
    await promise

    expect(debug).toHaveBeenCalledWith('indexer.health-failed', { attempt: 1, message: 'offline' })
  })

  it('keeps polling when the health check is temporarily unreachable', async () => {
    const debug = vi.fn<SdkLogger['debug']>()
    setSdkLogger({
      debug,
      info: vi.fn<SdkLogger['info']>(),
      warn: vi.fn<SdkLogger['warn']>(),
      error: vi.fn<SdkLogger['error']>(),
    })
    healthCheck.mockRejectedValueOnce(new Error('unreachable')).mockResolvedValueOnce({ round: 10n })

    let resolved = false
    const promise = waitForIndexerRound(8n, 10_000, 250).then(() => {
      resolved = true
    })

    await vi.advanceTimersByTimeAsync(250)
    await vi.advanceTimersByTimeAsync(250)
    await promise

    expect(resolved).toBe(true)
    expect(healthCheck).toHaveBeenCalledTimes(2)
    expect(debug).toHaveBeenCalledWith('indexer.health-failed', { attempt: 1, message: 'unreachable' })
    expect(debug).toHaveBeenCalledWith('indexer.wait.caught-up', expect.objectContaining({ indexedRound: '10' }))
  })
})

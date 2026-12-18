import { AlgorandClient } from '@algorandfoundation/algokit-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getCachedCampaigns, setCachedCampaigns } from '../campaigns/cache.js'
import { appCallCache, blockCache, loadOnce, pledgeCache } from '../claim-tree/indexer/cache.js'
import { EVENTS } from '../events.js'
import { loggerMock } from '../test/logger.js'
import { configureTestSdk } from '../test/sdk.js'
import { configureSdk, getSdkConfig, resetSdkConfig, rotateIndexer } from './config.js'
import { getSdkLogger } from './log.js'
import { SPECS_VERSION } from './specs-version.js'

afterEach(() => {
  resetSdkConfig()
  vi.restoreAllMocks()
})

describe('configureSdk', () => {
  it('requires configuration before use', async () => {
    vi.resetModules()
    const fresh = await import('./config.js')
    const { SdkError: FreshSdkError } = await import('../errors.js')
    let failure: unknown
    try {
      fresh.getSdkConfig()
    } catch (error: unknown) {
      failure = error
    }

    expect(failure).toBeInstanceOf(FreshSdkError)
    expect(failure).toMatchObject({ type: 'validation', message: 'SDK not configured: call configureSdk() first' })
  })

  it('builds an AlgorandClient for testnet, mainnet, and localnet presets', () => {
    const testNetSpy = vi.spyOn(AlgorandClient, 'testNet')
    const mainNetSpy = vi.spyOn(AlgorandClient, 'mainNet')
    const localNetSpy = vi.spyOn(AlgorandClient, 'defaultLocalNet')
    const cacheTimeoutSpy = vi.spyOn(AlgorandClient.prototype, 'setSuggestedParamsCacheTimeout')

    configureSdk({ network: 'testnet', registryAppId: 10n, vaultAppId: 20n }, loggerMock)
    expect(testNetSpy).toHaveBeenCalledOnce()
    expect(getSdkConfig().registryAppId).toBe(10n)
    expect(getSdkConfig().vaultAppId).toBe(20n)

    configureSdk({ network: 'mainnet', registryAppId: 30n, vaultAppId: 40n })
    expect(mainNetSpy).toHaveBeenCalledOnce()
    expect(getSdkConfig().registryAppId).toBe(30n)

    configureSdk({ network: 'localnet', registryAppId: 50n, vaultAppId: 60n })
    expect(localNetSpy).toHaveBeenCalledOnce()
    expect(getSdkConfig().vaultAppId).toBe(60n)
    expect(cacheTimeoutSpy).toHaveBeenCalledTimes(3)
    expect(cacheTimeoutSpy).toHaveBeenNthCalledWith(1, 0)
    expect(cacheTimeoutSpy).toHaveBeenNthCalledWith(2, 0)
    expect(cacheTimeoutSpy).toHaveBeenNthCalledWith(3, 0)
  })

  it('builds an AlgorandClient from custom algod and indexer endpoints', () => {
    const fromConfigSpy = vi.spyOn(AlgorandClient, 'fromConfig')
    const cacheTimeoutSpy = vi.spyOn(AlgorandClient.prototype, 'setSuggestedParamsCacheTimeout')
    const algod = { server: 'http://localhost', port: 4001, token: 'a'.repeat(64) }
    const indexer = { server: 'http://localhost', port: 8980, token: 'a'.repeat(64) }

    configureSdk({ algod, indexer, registryAppId: 7n, vaultAppId: 8n }, loggerMock)

    expect(fromConfigSpy).toHaveBeenCalledWith({ algodConfig: algod, indexerConfig: indexer })
    expect(cacheTimeoutSpy).toHaveBeenCalledWith(0)
    expect(getSdkConfig().registryAppId).toBe(7n)
    expect(getSdkConfig().vaultAppId).toBe(8n)
  })

  it('builds one client per indexer fallback and rotates in order', () => {
    const fromConfigSpy = vi.spyOn(AlgorandClient, 'fromConfig')
    const algod = { server: 'http://localhost', port: 4001, token: 'a'.repeat(64) }
    const indexer = { server: 'https://primary.example', token: '' }
    const fallback = { server: 'https://fallback.example', token: '' }
    configureSdk({ algod, indexer, indexerFallbacks: [fallback], registryAppId: 1n, vaultAppId: 2n }, loggerMock)

    expect(fromConfigSpy).toHaveBeenCalledTimes(2)
    expect(fromConfigSpy).toHaveBeenNthCalledWith(1, { algodConfig: algod, indexerConfig: indexer })
    expect(fromConfigSpy).toHaveBeenNthCalledWith(2, { algodConfig: algod, indexerConfig: fallback })
    const primary = getSdkConfig().algorand

    expect(rotateIndexer()).toBe(true)
    expect(getSdkConfig().algorand).not.toBe(primary)
    expect(loggerMock.warn).toHaveBeenCalledWith('indexer.rotated', { from: 0, to: 1 })

    // Two endpoints keep cycling, so the next read starts from the endpoint after the last failure.
    expect(rotateIndexer()).toBe(true)
    expect(getSdkConfig().algorand).toBe(primary)
  })

  it('does not rotate a single-endpoint session or clear its caches', async () => {
    configureTestSdk()
    await loadOnce(appCallCache, 1n, () => Promise.resolve([]), 'calls')

    expect(rotateIndexer()).toBe(false)
    expect(appCallCache.size).toBe(1)
  })

  it('clears session caches when rotating to a fallback indexer', async () => {
    const algod = { server: 'http://localhost', port: 4001, token: 'a'.repeat(64) }
    const indexer = { server: 'https://primary.example', token: '' }
    const fallback = { server: 'https://fallback.example', token: '' }
    configureSdk({ algod, indexer, indexerFallbacks: [fallback], registryAppId: 1n, vaultAppId: 2n }, loggerMock)

    await loadOnce(appCallCache, 1n, () => Promise.resolve([]), 'calls')
    await loadOnce(pledgeCache, '2:vault', () => Promise.resolve([]), 'pledges')
    await loadOnce(blockCache, 2n, () => Promise.resolve({}), 'block')
    setCachedCampaigns({ campaigns: [], nowSeconds: 1n })

    expect(rotateIndexer()).toBe(true)
    expect(appCallCache.size).toBe(0)
    expect(pledgeCache.size).toBe(0)
    expect(blockCache.size).toBe(0)
    expect(getCachedCampaigns()).toBeUndefined()
  })

  it('stores the session and logs the configuration', () => {
    const algorand = configureTestSdk({ logger: loggerMock })
    expect(getSdkConfig().algorand).toBe(algorand)
    expect(getSdkConfig().registryAppId).toStrictEqual(1001n)
    expect(getSdkConfig().vaultAppId).toStrictEqual(2002n)
    expect(loggerMock.info).toHaveBeenCalledWith('sdk.configured', {
      registryAppId: '1001',
      vaultAppId: '2002',
      specsVersion: SPECS_VERSION,
    })
  })

  it('installs the structured logger and resets it when omitted', () => {
    configureTestSdk({ logger: loggerMock })
    getSdkLogger().info(EVENTS.sdkConfigured.name, { a: 1 })
    expect(loggerMock.info).toHaveBeenCalledWith(EVENTS.sdkConfigured.name, { a: 1 })

    configureTestSdk()
    getSdkLogger().info(EVENTS.campaignRead.name, { a: 2 })
    expect(loggerMock.info).not.toHaveBeenCalledWith(EVENTS.campaignRead.name, { a: 2 })
  })

  it('resets the configured session', () => {
    configureTestSdk()
    resetSdkConfig()
    expect(() => getSdkConfig()).toThrow('SDK not configured: call configureSdk() first')
  })

  it('clears session caches when configuring and resetting', async () => {
    await loadOnce(appCallCache, 1n, () => Promise.resolve([]), 'calls')
    await loadOnce(pledgeCache, '2:vault', () => Promise.resolve([]), 'pledges')
    await loadOnce(blockCache, 2n, () => Promise.resolve({}), 'block')
    setCachedCampaigns({ campaigns: [], nowSeconds: 1n })

    configureTestSdk()

    expect(appCallCache.size).toBe(0)
    expect(pledgeCache.size).toBe(0)
    expect(blockCache.size).toBe(0)
    expect(getCachedCampaigns()).toBeUndefined()

    await loadOnce(appCallCache, 3n, () => Promise.resolve([]), 'calls')
    await loadOnce(pledgeCache, '4:vault', () => Promise.resolve([]), 'pledges')
    await loadOnce(blockCache, 4n, () => Promise.resolve({}), 'block')
    setCachedCampaigns({ campaigns: [], nowSeconds: 2n })

    resetSdkConfig()

    expect(appCallCache.size).toBe(0)
    expect(pledgeCache.size).toBe(0)
    expect(blockCache.size).toBe(0)
    expect(getCachedCampaigns()).toBeUndefined()
  })
})

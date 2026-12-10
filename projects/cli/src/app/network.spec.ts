import type * as Sdk from '@kasakame/sdk'
import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CliOptions } from '../options.js'
import { configureNetwork, createSdkLogWriter, serializeLogContext } from './network.js'

const algorandMocks = vi.hoisted(() => {
  const testnet = { network: 'testnet' }
  const localnet = { network: 'localnet' }
  const custom = { network: 'custom' }
  return {
    testnet,
    localnet,
    custom,
    testNet: vi.fn<(...args: unknown[]) => unknown>(() => testnet),
    defaultLocalNet: vi.fn<(...args: unknown[]) => unknown>(() => localnet),
    fromEnvironment: vi.fn<(...args: unknown[]) => unknown>(() => custom),
  }
})
const configureSdkMock = vi.hoisted(() => vi.fn<(config: unknown, logger: Sdk.SdkLogger) => void>())
const warningLogger = vi.hoisted(() => ({ level: 'warn' }))
const configureConfigMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => unknown>())

vi.mock('@algorandfoundation/algokit-utils', () => ({
  AlgorandClient: {
    testNet: algorandMocks.testNet,
    defaultLocalNet: algorandMocks.defaultLocalNet,
    fromEnvironment: algorandMocks.fromEnvironment,
  },
  Config: { configure: configureConfigMock },
}))
vi.mock('@algorandfoundation/algokit-utils/types/logging', () => ({ warningConsoleLogger: warningLogger }))
vi.mock('@kasakame/sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof Sdk>()
  return { ...actual, configureSdk: configureSdkMock }
})

function options(overrides: Partial<CliOptions> = {}): CliOptions {
  return {
    command: 'refund',
    appId: 1n,
    network: 'testnet',
    signer: 'wallet',
    dryRun: false,
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('configureNetwork', () => {
  it('keeps the SDK logger at warnings', () => {
    configureNetwork(options())

    expect(configureConfigMock).toHaveBeenCalledWith({ logger: warningLogger })
  })

  it('writes all diagnostics at debug', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    configureNetwork(options({ logLevel: 'debug' }))

    const logger = configureSdkMock.mock.calls[0]?.[1]
    assert(logger !== undefined)
    logger.debug('refund.reroute', { appId: '9', route: 'vault' })
    logger.info('sdk.configured')
    logger.warn('indexer.timeout', { round: '8' })
    logger.error('refund.reroute', { type: 'contract' })

    expect(errorSpy).toHaveBeenCalledWith('[sdk:debug] refund.reroute {"appId":"9","route":"vault"}')
    expect(errorSpy).toHaveBeenCalledWith('[sdk:info] sdk.configured')
    expect(errorSpy).toHaveBeenCalledWith('[sdk:warn] indexer.timeout {"round":"8"}')
    expect(errorSpy).toHaveBeenCalledWith('[sdk:error] refund.reroute {"type":"contract"}')
  })

  it('filters diagnostics at the CLI boundary', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    configureNetwork(options({ logLevel: 'warn' }))

    const logger = configureSdkMock.mock.calls[0]?.[1]
    assert(logger !== undefined)
    logger.debug('refund.reroute', { appId: '9', route: 'vault' })
    logger.info('sdk.configured')
    logger.warn('indexer.timeout', { round: '8' })

    expect(errorSpy).not.toHaveBeenCalledWith('[sdk:debug] refund.reroute {"appId":"9","route":"vault"}')
    expect(errorSpy).not.toHaveBeenCalledWith('[sdk:info] sdk.configured')
    expect(errorSpy).toHaveBeenCalledWith('[sdk:warn] indexer.timeout {"round":"8"}')
  })

  it('configures TestNet with explicit app ids', () => {
    configureNetwork(options({ vaultAppId: 2n, registryAppId: 3n }))

    expect(algorandMocks.testNet).toHaveBeenCalled()
    expect(configureSdkMock).toHaveBeenCalledWith({
      algorand: algorandMocks.testnet,
      registryAppId: 3n,
      vaultAppId: 2n,
    })
  })

  it('configures LocalNet and defaults the registry to zero', () => {
    configureNetwork(options({ network: 'localnet', signer: 'mnemonic', vaultAppId: 7n }))

    expect(algorandMocks.defaultLocalNet).toHaveBeenCalled()
    expect(configureSdkMock).toHaveBeenCalledWith({
      algorand: algorandMocks.localnet,
      registryAppId: 0n,
      vaultAppId: 7n,
    })
  })

  it('configures a custom network from the environment', () => {
    vi.stubEnv('ALGOD_SERVER', 'http://algod')
    vi.stubEnv('INDEXER_SERVER', 'http://indexer')

    configureNetwork(options({ network: 'custom', signer: 'mnemonic', vaultAppId: 7n, registryAppId: 0n }))

    expect(algorandMocks.fromEnvironment).toHaveBeenCalled()
    expect(configureSdkMock).toHaveBeenCalledWith({
      algorand: algorandMocks.custom,
      registryAppId: 0n,
      vaultAppId: 7n,
    })
  })

  it('rejects a custom network without algod and indexer URLs', () => {
    vi.stubEnv('ALGOD_SERVER', '')
    vi.stubEnv('INDEXER_SERVER', '')

    expect(() => {
      configureNetwork(options({ network: 'custom', signer: 'mnemonic', vaultAppId: 7n }))
    }).toThrow('Custom network requires ALGOD_SERVER and INDEXER_SERVER')
    expect(algorandMocks.fromEnvironment).not.toHaveBeenCalled()
    expect(configureSdkMock).not.toHaveBeenCalled()
  })

  it('rejects a custom network without an indexer URL', () => {
    vi.stubEnv('ALGOD_SERVER', 'http://algod')
    vi.stubEnv('INDEXER_SERVER', '')

    expect(() => {
      configureNetwork(options({ network: 'custom', signer: 'mnemonic', vaultAppId: 7n }))
    }).toThrow('Custom network requires ALGOD_SERVER and INDEXER_SERVER')
  })

  it('passes zero for missing app ids', () => {
    configureNetwork(options())

    expect(configureSdkMock).toHaveBeenCalledWith({
      algorand: algorandMocks.testnet,
      registryAppId: 0n,
      vaultAppId: 0n,
    })
  })
})

describe('serializeLogContext', () => {
  it('serializes bigint, Error with cause, shared references, and circular structures', () => {
    const shared = { amount: 500n }
    const circular: Record<string, unknown> = { label: 'loop' }
    circular.self = circular
    const list: unknown[] = [1n]
    list.push(list)
    const nestedError = new Error('outer', { cause: new Error('inner') })

    const parsed: unknown = JSON.parse(
      serializeLogContext({
        first: shared,
        second: shared,
        circular,
        list,
        nestedError,
        bareError: new Error('plain'),
        empty: null,
      }),
    )

    expect(parsed).toStrictEqual({
      first: { amount: '500' },
      second: { amount: '500' },
      circular: { label: 'loop', self: '[Circular]' },
      list: ['1', '[Circular]'],
      nestedError: { name: 'Error', message: 'outer', cause: { name: 'Error', message: 'inner' } },
      bareError: { name: 'Error', message: 'plain' },
      empty: null,
    })
  })
})

describe('createSdkLogWriter', () => {
  it('swallows sink and serialization failures without throwing', () => {
    const throwingSink = createSdkLogWriter(() => {
      throw new Error('EPIPE')
    })
    const poisoned: Record<string, unknown> = {}
    Object.defineProperty(poisoned, 'boom', {
      enumerable: true,
      get() {
        throw new Error('getter failed')
      },
    })
    const safeLines: string[] = []
    const writer = createSdkLogWriter((line) => {
      safeLines.push(line)
    })

    expect(() => {
      throwingSink.info('sdk.configured')
      writer.error('refund.failed', poisoned)
      writer.debug('refund.reroute', { appId: 42n })
    }).not.toThrow()
    expect(safeLines).toStrictEqual(['[sdk:debug] refund.reroute {"appId":"42"}'])
  })
})

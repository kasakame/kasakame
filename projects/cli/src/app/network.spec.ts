import type * as Sdk from '@kasakame/sdk'
import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setCliLogLevel } from '../log.js'
import type { CliOptions } from '../options.js'
import { configureNetwork } from './network.js'

const configureSdkMock = vi.hoisted(() => vi.fn<(config: unknown, logger?: Sdk.SdkLogger) => void>())
const warningLogger = vi.hoisted(() => ({ level: 'warn' }))
const configureConfigMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => unknown>())

vi.mock('@algorandfoundation/algokit-utils', () => ({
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
  setCliLogLevel(undefined)
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('configureNetwork', () => {
  it('keeps the AlgoKit logger at warnings', () => {
    configureNetwork(options())

    expect(configureConfigMock).toHaveBeenCalledWith({ logger: warningLogger })
  })

  it('writes all diagnostics at debug and logs the network configuration', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    configureNetwork(options({ logLevel: 'debug', registryAppId: 3n, vaultAppId: 2n }))

    expect(errorSpy).toHaveBeenCalledWith(
      '[cli:debug] network.configured {"network":"testnet","registryAppId":"3","vaultAppId":"2","logLevel":"debug"}',
    )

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

    expect(configureSdkMock).toHaveBeenCalledWith({
      network: 'testnet',
      registryAppId: 3n,
      vaultAppId: 2n,
    })
  })

  it('configures LocalNet and defaults the registry to zero', () => {
    configureNetwork(options({ network: 'localnet', signer: 'mnemonic', vaultAppId: 7n }))

    expect(configureSdkMock).toHaveBeenCalledWith({
      network: 'localnet',
      registryAppId: 0n,
      vaultAppId: 7n,
    })
  })

  it('configures a custom network from the environment', () => {
    vi.stubEnv('ALGOD_SERVER', 'http://algod')
    vi.stubEnv('ALGOD_PORT', '')
    vi.stubEnv('ALGOD_TOKEN', '')
    vi.stubEnv('INDEXER_SERVER', 'http://indexer')
    vi.stubEnv('INDEXER_PORT', '')
    vi.stubEnv('INDEXER_TOKEN', '')

    configureNetwork(options({ network: 'custom', signer: 'mnemonic', vaultAppId: 7n, registryAppId: 0n }))

    expect(configureSdkMock).toHaveBeenCalledWith({
      algod: { server: 'http://algod' },
      indexer: { server: 'http://indexer' },
      registryAppId: 0n,
      vaultAppId: 7n,
    })
  })

  it('passes optional custom ports and tokens when set', () => {
    vi.stubEnv('ALGOD_SERVER', 'http://algod')
    vi.stubEnv('ALGOD_PORT', '4001')
    vi.stubEnv('ALGOD_TOKEN', 'algod-token')
    vi.stubEnv('INDEXER_SERVER', 'http://indexer')
    vi.stubEnv('INDEXER_PORT', '8980')
    vi.stubEnv('INDEXER_TOKEN', 'indexer-token')

    configureNetwork(options({ network: 'custom', signer: 'mnemonic', vaultAppId: 7n, registryAppId: 9n }))

    expect(configureSdkMock).toHaveBeenCalledWith({
      algod: { server: 'http://algod', port: '4001', token: 'algod-token' },
      indexer: { server: 'http://indexer', port: '8980', token: 'indexer-token' },
      registryAppId: 9n,
      vaultAppId: 7n,
    })
  })

  it('rejects a custom network without algod and indexer URLs', () => {
    vi.stubEnv('ALGOD_SERVER', '')
    vi.stubEnv('INDEXER_SERVER', '')

    expect(() => {
      configureNetwork(options({ network: 'custom', signer: 'mnemonic', vaultAppId: 7n }))
    }).toThrow('Custom network requires ALGOD_SERVER and INDEXER_SERVER')
    expect(configureSdkMock).not.toHaveBeenCalled()
  })

  it('rejects a custom network without an indexer URL', () => {
    vi.stubEnv('ALGOD_SERVER', 'http://algod')
    vi.stubEnv('INDEXER_SERVER', '')

    expect(() => {
      configureNetwork(options({ network: 'custom', signer: 'mnemonic', vaultAppId: 7n }))
    }).toThrow('Custom network requires ALGOD_SERVER and INDEXER_SERVER')
  })

  it('rejects a custom server that is not an http(s) URL', () => {
    vi.stubEnv('ALGOD_SERVER', 'not a url')
    vi.stubEnv('INDEXER_SERVER', 'http://indexer')

    expect(() => {
      configureNetwork(options({ network: 'custom', signer: 'mnemonic', vaultAppId: 7n }))
    }).toThrow('ALGOD_SERVER must be an http(s) URL')
    expect(configureSdkMock).not.toHaveBeenCalled()
  })

  it('rejects a non-http custom server protocol', () => {
    vi.stubEnv('ALGOD_SERVER', 'ftp://algod')
    vi.stubEnv('INDEXER_SERVER', 'http://indexer')

    expect(() => {
      configureNetwork(options({ network: 'custom', signer: 'mnemonic', vaultAppId: 7n }))
    }).toThrow('ALGOD_SERVER must be an http(s) URL')
  })

  it('rejects a non-numeric custom port', () => {
    vi.stubEnv('ALGOD_SERVER', 'http://algod')
    vi.stubEnv('ALGOD_PORT', 'abc')
    vi.stubEnv('INDEXER_SERVER', 'http://indexer')

    expect(() => {
      configureNetwork(options({ network: 'custom', signer: 'mnemonic', vaultAppId: 7n }))
    }).toThrow('ALGOD_PORT must be a port between 1 and 65535')
  })

  it('rejects an out-of-range custom port', () => {
    vi.stubEnv('ALGOD_SERVER', 'http://algod')
    vi.stubEnv('ALGOD_PORT', '70000')
    vi.stubEnv('INDEXER_SERVER', 'http://indexer')

    expect(() => {
      configureNetwork(options({ network: 'custom', signer: 'mnemonic', vaultAppId: 7n }))
    }).toThrow('ALGOD_PORT must be a port between 1 and 65535')
  })

  it('rejects an invalid indexer URL and port', () => {
    vi.stubEnv('ALGOD_SERVER', 'http://algod')
    vi.stubEnv('INDEXER_SERVER', 'not a url')

    expect(() => {
      configureNetwork(options({ network: 'custom', signer: 'mnemonic', vaultAppId: 7n }))
    }).toThrow('INDEXER_SERVER must be an http(s) URL')

    vi.stubEnv('INDEXER_SERVER', 'http://indexer')
    vi.stubEnv('INDEXER_PORT', 'abc')

    expect(() => {
      configureNetwork(options({ network: 'custom', signer: 'mnemonic', vaultAppId: 7n }))
    }).toThrow('INDEXER_PORT must be a port between 1 and 65535')
  })

  it('accepts https custom servers', () => {
    vi.stubEnv('ALGOD_SERVER', 'https://algod')
    vi.stubEnv('INDEXER_SERVER', 'https://indexer')

    configureNetwork(options({ network: 'custom', signer: 'mnemonic', vaultAppId: 7n, registryAppId: 0n }))

    expect(configureSdkMock).toHaveBeenCalledWith({
      algod: { server: 'https://algod' },
      indexer: { server: 'https://indexer' },
      registryAppId: 0n,
      vaultAppId: 7n,
    })
  })

  it('passes zero for missing app ids', () => {
    configureNetwork(options())

    expect(configureSdkMock).toHaveBeenCalledWith({
      network: 'testnet',
      registryAppId: 0n,
      vaultAppId: 0n,
    })
  })
})

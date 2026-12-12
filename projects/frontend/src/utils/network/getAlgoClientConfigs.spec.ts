import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  appIdFromEnv,
  getAlgodConfigFromViteEnvironment,
  getAlgoNetworkFromViteEnvironment,
  getCaipChainIdFromViteEnvironment,
  getIndexerConfigFromViteEnvironment,
  getKmdConfigFromViteEnvironment,
} from './getAlgoClientConfigs'

describe('appIdFromEnv', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('reads a positive app id from the environment', () => {
    expect(appIdFromEnv('VITE_REGISTRY_APP_ID')).toBe(1001n)
  })

  it('reads zero when the variable is absent', () => {
    vi.stubEnv('VITE_REGISTRY_APP_ID', undefined)
    expect(appIdFromEnv('VITE_REGISTRY_APP_ID')).toBe(0n)
  })

  it('reads zero for non-positive values', () => {
    vi.stubEnv('VITE_REGISTRY_APP_ID', '0')
    expect(appIdFromEnv('VITE_REGISTRY_APP_ID')).toBe(0n)
  })
})

describe('network resolution', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('reads and lowercases the configured network', () => {
    vi.stubEnv('VITE_ALGOD_NETWORK', 'TestNet')
    expect(getAlgoNetworkFromViteEnvironment()).toBe('testnet')
  })

  it('defaults to localnet when unset or empty', () => {
    vi.stubEnv('VITE_ALGOD_NETWORK', undefined)
    expect(getAlgoNetworkFromViteEnvironment()).toBe('localnet')
    vi.stubEnv('VITE_ALGOD_NETWORK', '')
    expect(getAlgoNetworkFromViteEnvironment()).toBe('localnet')
  })

  it('builds the CAIP-2 chain id', () => {
    vi.stubEnv('VITE_ALGOD_NETWORK', 'testnet')
    expect(getCaipChainIdFromViteEnvironment()).toBe('algorand:testnet')
  })
})

describe('client configs', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('reads full configs from the environment', () => {
    vi.stubEnv('VITE_ALGOD_SERVER', 'http://algod')
    vi.stubEnv('VITE_ALGOD_PORT', '4001')
    vi.stubEnv('VITE_ALGOD_TOKEN', 'token')
    vi.stubEnv('VITE_ALGOD_NETWORK', 'localnet')
    expect(getAlgodConfigFromViteEnvironment()).toStrictEqual({ server: 'http://algod', port: '4001', token: 'token', network: 'localnet' })
  })

  it('defaults missing algod optionals to empty strings and localnet', () => {
    vi.stubEnv('VITE_ALGOD_PORT', undefined)
    vi.stubEnv('VITE_ALGOD_TOKEN', undefined)
    vi.stubEnv('VITE_ALGOD_NETWORK', undefined)
    expect(getAlgodConfigFromViteEnvironment()).toStrictEqual({ server: 'http://localhost', port: '', token: '', network: 'localnet' })
  })

  it('defaults missing indexer optionals to empty strings and localnet', () => {
    vi.stubEnv('VITE_INDEXER_PORT', undefined)
    vi.stubEnv('VITE_INDEXER_TOKEN', undefined)
    vi.stubEnv('VITE_ALGOD_NETWORK', undefined)
    expect(getIndexerConfigFromViteEnvironment()).toStrictEqual({ server: 'http://localhost', port: '', token: '', network: 'localnet' })
  })

  it('defaults missing kmd optionals to empty strings', () => {
    vi.stubEnv('VITE_KMD_PORT', undefined)
    vi.stubEnv('VITE_KMD_TOKEN', undefined)
    vi.stubEnv('VITE_KMD_WALLET', undefined)
    vi.stubEnv('VITE_KMD_PASSWORD', undefined)
    expect(getKmdConfigFromViteEnvironment()).toStrictEqual({ server: 'http://localhost', port: '', token: '', wallet: '', password: '' })
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'

function chainId(wallet: { id: string } | undefined): unknown {
  if (wallet === undefined) return undefined
  const options: unknown = Reflect.get(wallet, 'options')
  return typeof options === 'object' && options !== null && 'chainId' in options ? options.chainId : undefined
}

describe('loadWalletManager', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it('returns the KMD wallet on localnet', async () => {
    const { loadWalletManager } = await import('./wallets')
    const manager = await loadWalletManager()

    expect(manager.wallets.map((wallet) => wallet.id)).toStrictEqual(['kmd'])
    expect(await loadWalletManager()).toBe(manager)
  })

  it('returns Defly, Pera, and Exodus elsewhere', async () => {
    vi.stubEnv('VITE_ALGOD_NETWORK', 'testnet')
    const { loadWalletManager } = await import('./wallets')
    const manager = await loadWalletManager()

    expect(manager.wallets.map((wallet) => wallet.id).sort()).toStrictEqual(['defly', 'exodus', 'pera'])
    expect(chainId(manager.wallets.find((wallet) => wallet.id === 'pera'))).toBe(416002)
    expect(chainId(manager.wallets.find((wallet) => wallet.id === 'defly'))).toBe(416002)
    expect(await loadWalletManager()).toBe(manager)
  })

  it('pins wallet sessions to MainNet', async () => {
    vi.stubEnv('VITE_ALGOD_NETWORK', 'mainnet')
    const { loadWalletManager } = await import('./wallets')
    const manager = await loadWalletManager()

    expect(chainId(manager.wallets.find((wallet) => wallet.id === 'pera'))).toBe(416001)
    expect(chainId(manager.wallets.find((wallet) => wallet.id === 'defly'))).toBe(416001)
    expect(chainId(manager.wallets.find((wallet) => wallet.id === 'exodus'))).toBeUndefined()
  })

  it('leaves wallet sessions unpinned on an unknown network', async () => {
    vi.stubEnv('VITE_ALGOD_NETWORK', 'fnet')
    const { loadWalletManager } = await import('./wallets')

    expect(chainId((await loadWalletManager()).wallets.find((wallet) => wallet.id === 'pera'))).toBeUndefined()
  })

  it('defaults to the LocalNet wallet when the network is unset', async () => {
    vi.stubEnv('VITE_ALGOD_NETWORK', undefined)
    const { loadWalletManager } = await import('./wallets')

    expect((await loadWalletManager()).wallets.map((wallet) => wallet.id)).toStrictEqual(['kmd'])
  })

  it('serializes object tokens for header auth', async () => {
    vi.stubEnv('VITE_ALGOD_NETWORK', 'testnet')
    vi.doMock('../utils/network/getAlgoClientConfigs', () => ({
      getAlgoNetworkFromViteEnvironment: () => 'testnet',
      getAlgodConfigFromViteEnvironment: () => ({
        server: 'http://localhost',
        port: '4001',
        token: { 'X-Api-Key': 'secret' },
        network: 'testnet',
      }),
      getKmdConfigFromViteEnvironment: () => ({
        server: 'http://localhost',
        port: '4002',
        token: { 'X-Api-Key': 'secret' },
        wallet: 'w',
        password: '',
      }),
    }))
    const { loadWalletManager } = await import('./wallets')
    const manager = await loadWalletManager()

    expect(manager.networkConfig['testnet']?.algod.token).toBe('{"X-Api-Key":"secret"}')
  })

  it('serializes an object KMD token on localnet', async () => {
    vi.doMock('../utils/network/getAlgoClientConfigs', () => ({
      getAlgoNetworkFromViteEnvironment: () => 'localnet',
      getAlgodConfigFromViteEnvironment: () => ({
        server: 'http://localhost',
        port: '4001',
        token: 'a'.repeat(64),
        network: 'localnet',
      }),
      getKmdConfigFromViteEnvironment: () => ({
        server: 'http://localhost',
        port: '4002',
        token: { 'X-Api-Key': 'secret' },
        wallet: 'w',
        password: '',
      }),
    }))
    const { loadWalletManager } = await import('./wallets')
    const manager = await loadWalletManager()

    expect(manager.wallets.map((wallet) => wallet.id)).toStrictEqual(['kmd'])
  })

  it('retries after a failed load', async () => {
    let attempts = 0
    vi.doMock('../utils/network/getAlgoClientConfigs', () => ({
      getAlgoNetworkFromViteEnvironment: () => 'testnet',
      getAlgodConfigFromViteEnvironment: () => {
        attempts += 1
        if (attempts === 1) throw new Error('bad env')
        return { server: 'http://localhost', port: '4001', token: 'x', network: 'testnet' }
      },
      getKmdConfigFromViteEnvironment: () => ({
        server: 'http://localhost',
        port: '4002',
        token: '',
        wallet: 'w',
        password: '',
      }),
    }))
    const { loadWalletManager } = await import('./wallets')

    await expect(loadWalletManager()).rejects.toThrow('bad env')
    await expect(loadWalletManager()).resolves.toBeDefined()
  })
})

describe('disconnectQuietly', () => {
  it('disconnects quietly', async () => {
    const { disconnectQuietly } = await import('./wallets')
    const disconnect = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
    await expect(disconnectQuietly({ disconnect })).resolves.toBeUndefined()
    expect(disconnect).toHaveBeenCalledOnce()

    const failing = vi.fn<() => Promise<void>>().mockRejectedValue(new Error('already dead'))
    await expect(disconnectQuietly({ disconnect: failing })).resolves.toBeUndefined()

    await expect(disconnectQuietly(null)).resolves.toBeUndefined()
    await expect(disconnectQuietly(undefined)).resolves.toBeUndefined()
  })
})

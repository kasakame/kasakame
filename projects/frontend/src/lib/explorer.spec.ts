import { afterEach, describe, expect, it, vi } from 'vitest'
import { explorerAccountUrl, explorerTxUrl } from './explorer'

describe('explorerTxUrl', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('builds a TestNet transaction URL', () => {
    vi.stubEnv('VITE_ALGOD_NETWORK', 'testnet')
    expect(explorerTxUrl('TX')).toStrictEqual('https://lora.algokit.io/testnet/tx/TX')
  })

  it('defaults an empty network to LocalNet', () => {
    vi.stubEnv('VITE_ALGOD_NETWORK', '')
    expect(explorerTxUrl('TX')).toStrictEqual('https://lora.algokit.io/localnet/tx/TX')
  })

  it('encodes dynamic transaction ids', () => {
    vi.stubEnv('VITE_ALGOD_NETWORK', 'testnet')
    expect(explorerTxUrl('TX/../?x')).toStrictEqual('https://lora.algokit.io/testnet/tx/TX%2F..%2F%3Fx')
  })

  it('builds an encoded account URL', () => {
    vi.stubEnv('VITE_ALGOD_NETWORK', 'testnet')
    expect(explorerAccountUrl('ADDR/../')).toStrictEqual('https://lora.algokit.io/testnet/account/ADDR%2F..%2F/')
  })
})

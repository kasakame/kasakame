/* eslint-disable @typescript-eslint/consistent-type-assertions, @typescript-eslint/no-unsafe-class-instance-assignment -- SDK doubles */
/* eslint-disable @typescript-eslint/no-unsafe-type-assertion, no-restricted-syntax -- SDK doubles */
import type { AlgorandClient } from '@algorandfoundation/algokit-utils'
import type { Arc56Contract } from '@algorandfoundation/algokit-utils/types/app-arc56'
import type { Account } from 'algosdk'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { specProgramHash } from '../program-hash.js'
import { deployPlatform } from './platform.js'

const mocks = vi.hoisted(() => ({
  create: vi.fn<(options: unknown, args: unknown) => Promise<unknown>>(),
  call: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  payment: vi.fn<(args: Record<string, unknown>) => Promise<unknown>>(),
  getInformation: vi.fn<(address: string) => Promise<{ balance: { microAlgo: bigint }; minBalance: { microAlgo: bigint } }>>(),
}))

vi.mock('@algorandfoundation/algokit-utils/types/app-factory', () => ({
  AppFactory: class {
    send = { create: (args: unknown) => mocks.create(this.options, args), call: mocks.call }

    constructor(private readonly options: unknown) {}
  },
}))

const specs = {
  registry: { name: 'Registry', byteCode: { approval: 'AQ==', clear: 'Ag==' } } as Arc56Contract,
  vault: { name: 'Vault', byteCode: { approval: 'Aw==', clear: 'BA==' } } as Arc56Contract,
}
const owner = { addr: { toString: () => 'OWNER' } } as Account
const campaignProgramHash = new Uint8Array([9, 9])

function algorandMock(): AlgorandClient {
  return {
    send: { payment: mocks.payment },
    account: { getInformation: mocks.getInformation },
  } as unknown as AlgorandClient
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.create.mockImplementation((options: unknown) => {
    const { appSpec } = options as { appSpec: Arc56Contract }
    const isRegistry = appSpec === specs.registry
    return Promise.resolve({
      appClient: {
        appId: isRegistry ? 100n : 200n,
        appAddress: { toString: () => (isRegistry ? 'REGISTRY' : 'VAULT') },
        send: { call: mocks.call },
      },
    })
  })
  mocks.payment.mockResolvedValue({})
  mocks.getInformation.mockResolvedValue({ balance: { microAlgo: 1_000_000n }, minBalance: { microAlgo: 0n } })
})

describe('deployPlatform', () => {
  it('deploys, funds, and binds with the defaults', async () => {
    const stack = await deployPlatform(algorandMock(), {
      specs,
      owner,
      sweepTarget: 'SWEEP',
      vaultWindowSeconds: 123n,
      campaignProgramHash,
    })

    expect(stack.registry).toMatchObject({ appId: 100n, address: 'REGISTRY' })
    expect(stack.vault).toMatchObject({ appId: 200n, address: 'VAULT' })
    expect(mocks.create).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      expect.objectContaining({
        sender: 'OWNER',
        args: [campaignProgramHash, specProgramHash(specs.vault, 'vault spec'), 'SWEEP', 123n],
      }),
    )
    expect(mocks.create).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      expect.objectContaining({ sender: 'OWNER', args: [100n, 'SWEEP', 123n] }),
    )
    expect(mocks.payment).toHaveBeenCalledTimes(2)
    expect(mocks.payment).toHaveBeenCalledWith(expect.objectContaining({ sender: 'OWNER', receiver: 'REGISTRY' }))
    expect(mocks.payment).toHaveBeenCalledWith(expect.objectContaining({ sender: 'OWNER', receiver: 'VAULT' }))
    expect(mocks.call).toHaveBeenCalledWith({
      method: 'bindVault(uint64)void',
      args: [200n],
      sender: 'OWNER',
      appReferences: [200n],
      suppressLog: true,
    })
  })

  it('honors overrides and skips funding and binding', async () => {
    mocks.getInformation.mockImplementation((address: string) =>
      Promise.resolve({
        balance: { microAlgo: address === 'REGISTRY' ? 0n : 5n },
        minBalance: { microAlgo: 0n },
      }),
    )
    const customVaultHash = new Uint8Array([7])
    const stack = await deployPlatform(algorandMock(), {
      specs,
      owner,
      sweepTarget: 'SWEEP',
      vaultWindowSeconds: 123n,
      campaignProgramHash,
      vaultProgramHash: customVaultHash,
      registrySweepTarget: 'REGISTRY_SWEEP',
      registryWindowSeconds: 456n,
      registryFunding: 0n,
      vaultFunding: 5n,
      bindVault: false,
    })

    expect(stack.vault.appId).toBe(200n)
    expect(mocks.create).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      expect.objectContaining({ args: [campaignProgramHash, customVaultHash, 'REGISTRY_SWEEP', 456n] }),
    )
    expect(mocks.payment).toHaveBeenCalledTimes(1)
    expect(mocks.payment).toHaveBeenCalledWith(expect.objectContaining({ receiver: 'VAULT' }))
    expect(mocks.call).not.toHaveBeenCalled()
  })

  it('funds the registry and skips the vault', async () => {
    mocks.getInformation.mockImplementation((address: string) =>
      Promise.resolve({
        balance: { microAlgo: address === 'REGISTRY' ? 7n : 0n },
        minBalance: { microAlgo: 0n },
      }),
    )
    await deployPlatform(algorandMock(), {
      specs,
      owner,
      sweepTarget: 'SWEEP',
      vaultWindowSeconds: 123n,
      campaignProgramHash,
      registryFunding: 7n,
      vaultFunding: 0n,
    })

    expect(mocks.payment).toHaveBeenCalledTimes(1)
    expect(mocks.payment).toHaveBeenCalledWith(expect.objectContaining({ receiver: 'REGISTRY' }))
  })
})

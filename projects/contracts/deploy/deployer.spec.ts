import type { AlgorandClient } from '@algorandfoundation/algokit-utils'
import { XHDWalletAPI } from '@algorandfoundation/xhd-wallet-api'
import { PLATFORM_STORAGE_RESERVE_MICRO_ALGOS } from '@kasakame/constants'
import { PERA_ARC52_VECTOR } from '@kasakame/utils/testing'
import type { Mock } from 'vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { peraUniversalWalletAccount, resolveDeployerAccount } from './deployer'

const VECTOR_MNEMONIC = PERA_ARC52_VECTOR.mnemonic
const VECTOR_ADDRESS = PERA_ARC52_VECTOR.address

const ENV_KEYS = ['DEPLOYER_MNEMONIC', 'DEPLOYER_ADDRESS'] as const

function fakeAlgorand(): {
  algorand: AlgorandClient
  fromEnvironment: Mock<(...args: unknown[]) => unknown>
  setSigner: Mock<(...args: unknown[]) => unknown>
} {
  const fromEnvironment = vi.fn<(...args: unknown[]) => unknown>(() => ({ addr: 'ENVDEPLOYER' }))
  const setSigner = vi.fn<(...args: unknown[]) => unknown>()
  // eslint-disable-next-line no-restricted-syntax, @typescript-eslint/no-unsafe-type-assertion -- partial double: resolveDeployerAccount reads only account.fromEnvironment and account.setSigner.
  const algorand = { account: { fromEnvironment, setSigner } } as unknown as AlgorandClient
  return { algorand, fromEnvironment, setSigner }
}

afterEach(() => {
  vi.unstubAllEnvs()
})

beforeEach(() => {
  for (const key of ENV_KEYS) vi.stubEnv(key, undefined)
})

describe('deploy reserve', () => {
  it('funds each app account with 1 ALGO', () => {
    expect(PLATFORM_STORAGE_RESERVE_MICRO_ALGOS).toBe(1_000_000n)
  })
})

describe('resolveDeployerAccount', () => {
  it('uses the DEPLOYER environment account when no mnemonic is set', async () => {
    const { algorand, fromEnvironment, setSigner } = fakeAlgorand()

    await expect(resolveDeployerAccount(algorand)).resolves.toStrictEqual({ addr: 'ENVDEPLOYER' })
    expect(fromEnvironment).toHaveBeenCalledWith('DEPLOYER')
    expect(setSigner).not.toHaveBeenCalled()
  })

  it('treats an empty or short mnemonic as no mnemonic', async () => {
    const { algorand, fromEnvironment } = fakeAlgorand()

    vi.stubEnv('DEPLOYER_MNEMONIC', '')
    await expect(resolveDeployerAccount(algorand)).resolves.toStrictEqual({ addr: 'ENVDEPLOYER' })

    vi.stubEnv('DEPLOYER_MNEMONIC', 'one two three')
    await expect(resolveDeployerAccount(algorand)).resolves.toStrictEqual({ addr: 'ENVDEPLOYER' })
    expect(fromEnvironment).toHaveBeenCalledTimes(2)
  })

  it('requires DEPLOYER_ADDRESS alongside a 24-word mnemonic', async () => {
    vi.stubEnv('DEPLOYER_MNEMONIC', VECTOR_MNEMONIC)
    const { algorand } = fakeAlgorand()

    await expect(resolveDeployerAccount(algorand)).rejects.toThrow('DEPLOYER_ADDRESS is required')

    vi.stubEnv('DEPLOYER_ADDRESS', '')
    await expect(resolveDeployerAccount(algorand)).rejects.toThrow('DEPLOYER_ADDRESS is required')
  })

  it('derives the vector address and registers its signer', async () => {
    vi.stubEnv('DEPLOYER_MNEMONIC', VECTOR_MNEMONIC)
    vi.stubEnv('DEPLOYER_ADDRESS', VECTOR_ADDRESS)
    const { algorand, fromEnvironment, setSigner } = fakeAlgorand()

    const result = await resolveDeployerAccount(algorand)

    expect(result.addr.toString()).toBe(VECTOR_ADDRESS)
    expect(fromEnvironment).not.toHaveBeenCalled()
    expect(setSigner).toHaveBeenCalledWith(result.addr, expect.any(Function))
  })
})

describe('peraUniversalWalletAccount', () => {
  it('derives and signs for the ARC-52 reference vector', async () => {
    const { addr, publicKey, rawSigner } = await peraUniversalWalletAccount(VECTOR_MNEMONIC, VECTOR_ADDRESS)
    expect(addr).toBe(VECTOR_ADDRESS)

    const message = new TextEncoder().encode('kasakame universal wallet signer')
    const signature = await rawSigner(message)
    expect(await new XHDWalletAPI().verifyWithPublicKey(signature, message, publicKey)).toBe(true)
  })

  it('normalizes a multi-line mnemonic', async () => {
    const spaced = VECTOR_MNEMONIC.split(' ').join('\n')
    await expect(peraUniversalWalletAccount(spaced, VECTOR_ADDRESS)).resolves.toMatchObject({ addr: VECTOR_ADDRESS })
  })

  it('rejects an address that does not belong to the passphrase', async () => {
    await expect(
      peraUniversalWalletAccount(
        VECTOR_MNEMONIC,
        VECTOR_ADDRESS.replace(/./u, (c) => (c === 'A' ? 'B' : 'A')),
      ),
    ).rejects.toThrow('No account in the 24-word DEPLOYER_MNEMONIC')
  })
})

import type * as AlgokitUtils from '@algorandfoundation/algokit-utils'
import { PLATFORM_STORAGE_RESERVE_MICRO_ALGOS } from '@kasakame/constants'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deploy } from './claimsvault'
import { DEFAULT_REFUND_WINDOW_SECONDS } from './refund-window'

const mocks = vi.hoisted(() => {
  const readFileSync = vi.fn<(file: string) => string>()
  const payment = vi.fn<(args: { sender: unknown; receiver: unknown; amount: { microAlgos: bigint } }) => Promise<unknown>>()
  const create = vi.fn<(args: { method: string; args: unknown[]; sender: unknown; appReferences?: unknown[] }) => Promise<unknown>>()
  const bindVault = vi.fn<(...args: unknown[]) => Promise<unknown>>()
  const getAppClientById = vi.fn<(...args: unknown[]) => unknown>()
  const fromEnvironment = vi.fn<() => unknown>()
  const resolveDeployerAccount = vi.fn<() => Promise<unknown>>()
  const appFactory = vi.fn<(args: unknown) => void>()
  class AppFactory {
    readonly send = { create, call: bindVault }
    readonly getAppClientById = getAppClientById
    constructor(args: unknown) {
      appFactory(args)
    }
  }
  return { readFileSync, payment, create, bindVault, getAppClientById, fromEnvironment, resolveDeployerAccount, appFactory, AppFactory }
})

vi.mock('node:fs', () => ({ default: { readFileSync: mocks.readFileSync } }))
vi.mock('@algorandfoundation/algokit-utils', async (importOriginal) => ({
  ...(await importOriginal<typeof AlgokitUtils>()),
  AlgorandClient: { fromEnvironment: mocks.fromEnvironment },
}))
vi.mock('@algorandfoundation/algokit-utils/types/app-factory', () => ({ AppFactory: mocks.AppFactory }))
vi.mock('./deployer', () => ({ resolveDeployerAccount: mocks.resolveDeployerAccount }))

const DEPLOYER_ADDRESS = 'DEPLOYERADDRESS'
const REGISTRY_ID = 99n
const VAULT_ID = 4321n
const VAULT_ADDRESS = { toString: () => 'VAULTADDRESS' }
const DEPLOYER = { addr: { toString: () => DEPLOYER_ADDRESS } }
const VAULT_CLIENT = { appId: VAULT_ID, appAddress: VAULT_ADDRESS }

interface CompiledSpec {
  name: string
  byteCode: { approval: string; clear: string }
}

function compiledSpec(name: string): CompiledSpec {
  return { name, byteCode: { approval: 'AAEC', clear: 'AQ==' } }
}

const REGISTRY_SPEC = compiledSpec('Registry')
const VAULT_SPEC = compiledSpec('ClaimsVault')

const ENV_KEYS = ['ALGOD_SERVER', 'REGISTRY_APP_ID', 'SWEEP_TARGET', 'REFUND_WINDOW_SECONDS'] as const

const algorand = { send: { payment: mocks.payment } }
const log = vi.spyOn(console, 'log').mockImplementation(() => {})

function createArgs(): unknown[] {
  const call = mocks.create.mock.calls[0]?.[0]
  return call?.args ?? []
}

beforeEach(() => {
  vi.clearAllMocks()
  for (const key of ENV_KEYS) vi.stubEnv(key, undefined)
  vi.stubEnv('REGISTRY_APP_ID', REGISTRY_ID.toString())
  mocks.readFileSync.mockImplementation((file) => {
    if (file.endsWith('claimsvault/ClaimsVault.arc56.json')) return JSON.stringify(VAULT_SPEC)
    if (file.endsWith('registry/Registry.arc56.json')) return JSON.stringify(REGISTRY_SPEC)
    throw new Error(`unexpected read: ${file}`)
  })
  mocks.fromEnvironment.mockReturnValue(algorand)
  mocks.resolveDeployerAccount.mockResolvedValue(DEPLOYER)
  mocks.create.mockResolvedValue({ appClient: VAULT_CLIENT })
  mocks.getAppClientById.mockReturnValue({ send: { call: mocks.bindVault } })
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('deploy ClaimsVault', () => {
  it('requires REGISTRY_APP_ID', async () => {
    vi.stubEnv('REGISTRY_APP_ID', undefined)

    await expect(deploy()).rejects.toThrow('REGISTRY_APP_ID is not set')
    expect(mocks.appFactory).not.toHaveBeenCalled()
    expect(mocks.create).not.toHaveBeenCalled()
    expect(mocks.payment).not.toHaveBeenCalled()
  })

  it('rejects an empty REGISTRY_APP_ID', async () => {
    vi.stubEnv('REGISTRY_APP_ID', '')

    await expect(deploy()).rejects.toThrow('REGISTRY_APP_ID is not set')
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('deploys on LocalNet, funds the vault, and binds it to the Registry', async () => {
    await expect(deploy()).resolves.toBe(VAULT_ID)

    expect(mocks.appFactory).toHaveBeenNthCalledWith(1, { appSpec: VAULT_SPEC, algorand, defaultSender: DEPLOYER.addr })
    expect(mocks.appFactory).toHaveBeenNthCalledWith(2, { appSpec: REGISTRY_SPEC, algorand, defaultSender: DEPLOYER.addr })
    expect(mocks.create).toHaveBeenCalledWith({
      method: 'create(uint64,address,uint64)void',
      args: [REGISTRY_ID, DEPLOYER_ADDRESS, DEFAULT_REFUND_WINDOW_SECONDS],
      sender: DEPLOYER.addr,
      appReferences: [REGISTRY_ID],
    })
    expect(mocks.readFileSync).toHaveBeenCalledWith(expect.stringContaining('claimsvault/ClaimsVault.arc56.json'), 'utf8')
    expect(mocks.readFileSync).toHaveBeenCalledWith(expect.stringContaining('registry/Registry.arc56.json'), 'utf8')
    expect(mocks.getAppClientById).toHaveBeenCalledWith({ appId: REGISTRY_ID })
    expect(mocks.bindVault).toHaveBeenCalledWith({
      method: 'bindVault(uint64)void',
      args: [VAULT_ID],
      sender: DEPLOYER.addr,
      appReferences: [VAULT_ID],
      suppressLog: true,
    })
    expect(log).toHaveBeenCalledWith(expect.stringContaining(`Deployed ClaimsVault app ${VAULT_ID.toString()}`))
  })

  it('funds the vault account with the platform storage reserve', async () => {
    await deploy()

    const payment = mocks.payment.mock.calls[0]?.[0]
    expect(mocks.payment).toHaveBeenCalledWith(expect.objectContaining({ sender: DEPLOYER.addr, receiver: VAULT_ADDRESS }))
    expect(payment?.amount.microAlgos).toBe(PLATFORM_STORAGE_RESERVE_MICRO_ALGOS)
  })

  it('treats a localhost ALGOD_SERVER as LocalNet', async () => {
    vi.stubEnv('ALGOD_SERVER', 'http://localhost:4001')

    await deploy()

    expect(createArgs()).toContain(DEPLOYER_ADDRESS)
  })

  it('uses an explicit sweep target and refund window on a shared network', async () => {
    vi.stubEnv('ALGOD_SERVER', 'https://testnet-api.algonode.cloud')
    vi.stubEnv('SWEEP_TARGET', 'TREASURY')
    vi.stubEnv('REFUND_WINDOW_SECONDS', '2592000')

    await deploy()

    expect(createArgs()).toContain(REGISTRY_ID)
    expect(createArgs()).toContain('TREASURY')
    expect(createArgs()).toContain(2_592_000n)
  })
})

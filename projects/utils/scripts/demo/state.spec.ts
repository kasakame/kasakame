import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SeedState } from './state'

vi.mock('node:fs', () => ({
  default: {
    existsSync: vi.fn<(file: string) => boolean>(),
    readFileSync: vi.fn<(file: string, encoding: string) => string>(),
    writeFileSync: vi.fn<(file: string, contents: string) => void>(),
    rmSync: vi.fn<(file: string) => void>(),
  },
}))

const originalAlgodServer = process.env.ALGOD_SERVER
delete process.env.ALGOD_SERVER
const { NETWORK, STATE_PATH, appIdBytes, clearSeedState, isLocalNet, readSeedState, requireRegistryId, vaultBoxName, writeSeedState } =
  await import('./state')

const existsSync = vi.mocked(fs.existsSync)
const readFileSync = vi.mocked(fs.readFileSync)
const writeFileSync = vi.mocked(fs.writeFileSync)
const rmSync = vi.mocked(fs.rmSync)

const seedState: SeedState = { registryId: '1001', vaultId: '2002', campaigns: [{ appId: '3003', creator: 'alice' }] }

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  if (originalAlgodServer === undefined) delete process.env.ALGOD_SERVER
  else process.env.ALGOD_SERVER = originalAlgodServer
})

describe('state file location', () => {
  it('defaults to LocalNet when ALGOD_SERVER is unset', () => {
    expect(isLocalNet).toBe(true)
    expect(NETWORK).toBe('localnet')
    expect(path.basename(STATE_PATH)).toBe('.seed-state.localnet.json')
  })

  it('treats a localhost ALGOD_SERVER as LocalNet', async () => {
    process.env.ALGOD_SERVER = 'http://localhost:4001'
    vi.resetModules()

    const state = await import('./state')

    expect(state.isLocalNet).toBe(true)
    expect(state.NETWORK).toBe('localnet')
  })

  it('uses the testnet state file for a shared network', async () => {
    process.env.ALGOD_SERVER = 'https://testnet-api.algonode.cloud'
    vi.resetModules()

    const state = await import('./state')

    expect(state.isLocalNet).toBe(false)
    expect(state.NETWORK).toBe('testnet')
    expect(path.basename(state.STATE_PATH)).toBe('.seed-state.testnet.json')
  })
})

describe('readSeedState', () => {
  it('fails when the seed file does not exist', () => {
    existsSync.mockReturnValue(false)

    expect(() => readSeedState()).toThrow('No .seed-state.localnet.json found')
  })

  it('parses the seed file', () => {
    existsSync.mockReturnValue(true)
    readFileSync.mockReturnValue(JSON.stringify(seedState))

    expect(readSeedState()).toStrictEqual(seedState)
    expect(readFileSync).toHaveBeenCalledWith(STATE_PATH, 'utf8')
  })
})

describe('writeSeedState', () => {
  it('writes pretty-printed JSON with a trailing newline', () => {
    writeSeedState(seedState)

    expect(writeFileSync).toHaveBeenCalledWith(STATE_PATH, `${JSON.stringify(seedState, null, 2)}\n`)
  })
})

describe('clearSeedState', () => {
  it('removes the seed file', () => {
    clearSeedState()

    expect(rmSync).toHaveBeenCalledWith(STATE_PATH)
  })
})

describe('ABI helpers', () => {
  it('encodes an app id as eight big-endian bytes', () => {
    expect([...appIdBytes(0x0102_0304_0506_0708n)]).toStrictEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect([...appIdBytes(0n)]).toStrictEqual([0, 0, 0, 0, 0, 0, 0, 0])
  })

  it('builds the vault box key from the campaign app id', () => {
    expect([...vaultBoxName(0x0102_0304_0506_0708n)]).toStrictEqual([0x63, 1, 2, 3, 4, 5, 6, 7, 8])
    expect([...vaultBoxName(0n)]).toStrictEqual([0x63, 0, 0, 0, 0, 0, 0, 0, 0])
  })
})

describe('requireRegistryId', () => {
  it('returns the configured Registry id', () => {
    expect(requireRegistryId(seedState)).toBe(1001n)
  })

  it('fails when the state has no Registry id', () => {
    expect(() => requireRegistryId({ vaultId: '2002', campaigns: [] })).toThrow('seed state has no registryId')
    expect(() => requireRegistryId({ registryId: '', vaultId: '2002', campaigns: [] })).toThrow('seed state has no registryId')
  })
})

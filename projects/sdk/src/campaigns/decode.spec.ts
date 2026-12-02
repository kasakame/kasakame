import algosdk from 'algosdk'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SdkLogger } from '../runtime/log.js'
import { setSdkLogger } from '../runtime/log.js'
import { campaignStatusFromRaw, decodeGlobalState, isCampaignApp } from './decode.js'

const ZERO_ADDRESS = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY5HFKQ'

afterEach(() => {
  setSdkLogger(undefined)
})

function tealUint(value: bigint): algosdk.indexerModels.TealValue {
  return new algosdk.indexerModels.TealValue({ bytes: new Uint8Array(), type: 2, uint: value })
}

function tealBytes(value: Uint8Array): algosdk.indexerModels.TealValue {
  return new algosdk.indexerModels.TealValue({ bytes: value, type: 1, uint: 0n })
}

function kv(key: string, value: algosdk.indexerModels.TealValue): algosdk.indexerModels.TealKeyValue {
  return new algosdk.indexerModels.TealKeyValue({ key: new TextEncoder().encode(key), value })
}

function appParams(globalState: algosdk.indexerModels.TealKeyValue[]): algosdk.indexerModels.ApplicationParams {
  return new algosdk.indexerModels.ApplicationParams({
    approvalProgram: new Uint8Array(),
    clearStateProgram: new Uint8Array(),
    globalState,
  })
}

function campaignApp(overrides: { status?: bigint; raised?: bigint; n?: bigint } = {}): algosdk.indexerModels.Application {
  const globalState = [
    kv('creator', tealBytes(algosdk.decodeAddress(ZERO_ADDRESS).publicKey)),
    kv('title', tealBytes(new TextEncoder().encode('My first novel'))),
    kv('metadataUri', tealBytes(new TextEncoder().encode('ipfs://QmExample'))),
    kv('goal', tealUint(10_000_000n)),
    kv('deadline', tealUint(2_000n)),
    kv('raised', tealUint(overrides.raised ?? 5_000_000n)),
    kv('status', tealUint(overrides.status ?? 0n)),
    kv('root', tealBytes(new Uint8Array(32))),
    kv('n', tealUint(overrides.n ?? 0n)),
  ]
  return new algosdk.indexerModels.Application({ id: 42n, params: appParams(globalState) })
}

describe('decodeGlobalState', () => {
  it('decodes creator, title, metadata uri, goal, deadline, raised, status, and n', () => {
    const app = campaignApp({ n: 3n })
    const state = decodeGlobalState(app)
    expect(state.creator).toBe(ZERO_ADDRESS)
    expect(state.title).toBe('My first novel')
    expect(state.metadataUri).toBe('ipfs://QmExample')
    expect(state.goal).toBe(10_000_000n)
    expect(state.deadline).toBe(2_000n)
    expect(state.raised).toBe(5_000_000n)
    expect(state.status).toBe(0n)
    expect(state.n).toBe(3n)
  })

  it('ignores unknown keys', () => {
    const app = new algosdk.indexerModels.Application({
      id: 1n,
      params: appParams([kv('other', tealUint(7n))]),
    })
    const state = decodeGlobalState(app)
    expect(state).toStrictEqual({})
  })

  it('returns an empty object when global state is absent', () => {
    const app = new algosdk.indexerModels.Application({
      id: 1n,
      params: new algosdk.indexerModels.ApplicationParams({
        approvalProgram: new Uint8Array(),
        clearStateProgram: new Uint8Array(),
      }),
    })
    expect(decodeGlobalState(app)).toStrictEqual({})
  })
})

describe('campaignStatusFromRaw', () => {
  it('logs unknown status bytes and defaults to open', () => {
    const warn = vi.fn<SdkLogger['warn']>()
    setSdkLogger({
      debug: vi.fn<SdkLogger['debug']>(),
      info: vi.fn<SdkLogger['info']>(),
      warn,
      error: vi.fn<SdkLogger['error']>(),
    })
    expect(campaignStatusFromRaw(9n, 42n)).toBe('open')
    expect(warn).toHaveBeenCalledWith('campaign.decode.invalid-status', { appId: '42', rawStatus: '9' })
  })

  it('logs a missing status and defaults to open', () => {
    const warn = vi.fn<SdkLogger['warn']>()
    setSdkLogger({
      debug: vi.fn<SdkLogger['debug']>(),
      info: vi.fn<SdkLogger['info']>(),
      warn,
      error: vi.fn<SdkLogger['error']>(),
    })
    expect(campaignStatusFromRaw(undefined, 42n)).toBe('open')
    expect(warn).toHaveBeenCalledWith('campaign.decode.invalid-status', { appId: '42', rawStatus: 'missing' })
  })
})

describe('isCampaignApp', () => {
  it('returns true when all known keys are present', () => {
    expect(isCampaignApp(campaignApp())).toBe(true)
  })

  it('returns false when the root key is missing', () => {
    const app = new algosdk.indexerModels.Application({
      id: 1n,
      params: appParams([
        kv('creator', tealBytes(algosdk.decodeAddress(ZERO_ADDRESS).publicKey)),
        kv('title', tealBytes(new TextEncoder().encode('t'))),
        kv('metadataUri', tealBytes(new TextEncoder().encode('m'))),
        kv('goal', tealUint(1n)),
        kv('deadline', tealUint(2n)),
        kv('raised', tealUint(3n)),
        kv('status', tealUint(0n)),
      ]),
    })
    expect(isCampaignApp(app)).toBe(false)
  })

  it('returns false for unrelated apps', () => {
    const app = new algosdk.indexerModels.Application({
      id: 1n,
      params: appParams([kv('something-else', tealUint(1n))]),
    })
    expect(isCampaignApp(app)).toBe(false)
  })

  it('returns false when global state is absent', () => {
    const app = new algosdk.indexerModels.Application({
      id: 1n,
      params: new algosdk.indexerModels.ApplicationParams({
        approvalProgram: new Uint8Array(),
        clearStateProgram: new Uint8Array(),
      }),
    })
    expect(isCampaignApp(app)).toBe(false)
  })
})

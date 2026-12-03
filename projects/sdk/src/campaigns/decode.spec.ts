import algosdk from 'algosdk'
import { describe, expect, it } from 'vitest'
import { setSdkLogger } from '../runtime/log.js'
import { appParams, campaignApp, kv, tealUint } from '../test/campaigns.js'
import { loggerMock } from '../test/logger.js'
import { campaignState, campaignStatusFromRaw, decodeGlobalState } from './decode.js'

const ZERO_ADDRESS = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY5HFKQ'

describe('decodeGlobalState', () => {
  it('decodes creator, title, metadata uri, goal, deadline, raised, status, root, and n', () => {
    const app = campaignApp({ n: 3n })
    const state = decodeGlobalState(app)
    expect(state.creator).toBe(ZERO_ADDRESS)
    expect(state.title).toBe('My first novel')
    expect(state.metadataUri).toBe('ipfs://QmExample')
    expect(state.goal).toBe(10_000_000n)
    expect(state.deadline).toBe(2_000n)
    expect(state.raised).toBe(5_000_000n)
    expect(state.status).toBe(0n)
    expect(state.root).toHaveLength(32)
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
    const { warn } = loggerMock
    setSdkLogger(loggerMock)
    expect(campaignStatusFromRaw(9n, 42n)).toBe('open')
    expect(warn).toHaveBeenCalledWith('campaign.decode.invalid-status', { appId: '42', rawStatus: '9' })
  })

  it('logs a missing status and defaults to open', () => {
    const { warn } = loggerMock
    setSdkLogger(loggerMock)
    expect(campaignStatusFromRaw(undefined, 42n)).toBe('open')
    expect(warn).toHaveBeenCalledWith('campaign.decode.invalid-status', { appId: '42', rawStatus: 'missing' })
  })
})

describe('campaignState', () => {
  const CAMPAIGN_KEYS = ['creator', 'title', 'metadataUri', 'goal', 'deadline', 'raised', 'status', 'root', 'n'] as const

  it('returns the decoded state when all known keys are present', () => {
    const state = campaignState(campaignApp())
    expect(state).toMatchObject({ title: 'My first novel', raised: 5_000_000n })
  })

  it.each(CAMPAIGN_KEYS)('returns undefined when %s is missing', (missing) => {
    const base = campaignApp()
    const globalState = (base.params.globalState ?? []).filter((entry) => new TextDecoder().decode(entry.key) !== missing)
    const app = new algosdk.indexerModels.Application({ id: base.id, params: appParams(globalState) })
    expect(campaignState(app)).toBeUndefined()
  })

  it('returns undefined for unrelated apps', () => {
    const app = new algosdk.indexerModels.Application({
      id: 1n,
      params: appParams([kv('something-else', tealUint(1n))]),
    })
    expect(campaignState(app)).toBeUndefined()
  })

  it('returns undefined when global state is absent', () => {
    const app = new algosdk.indexerModels.Application({
      id: 1n,
      params: new algosdk.indexerModels.ApplicationParams({
        approvalProgram: new Uint8Array(),
        clearStateProgram: new Uint8Array(),
      }),
    })
    expect(campaignState(app)).toBeUndefined()
  })
})

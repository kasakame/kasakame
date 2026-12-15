import algosdk from 'algosdk'
import { describe, expect, it } from 'vitest'
import { setSdkLogger } from '../runtime/log.js'
import { appParams, campaignApp, kv, tealBytes, tealUint } from '../test/campaigns.js'
import { loggerMock } from '../test/logger.js'
import { campaignState, campaignStatusFromRaw, decodeCreateArgs, decodeGlobalState } from './decode.js'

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

  it('skips values whose type or length does not match the contract', () => {
    const app = new algosdk.indexerModels.Application({
      id: 1n,
      params: appParams([
        kv('creator', tealBytes(new Uint8Array(31))),
        kv('title', tealUint(7n)),
        kv('metadataUri', tealBytes(new TextEncoder().encode('ipfs://ok'))),
        kv('goal', tealBytes(new Uint8Array(8))),
        kv('root', tealBytes(new Uint8Array(16))),
        kv('deadline', tealUint(2_000n)),
      ]),
    })

    expect(decodeGlobalState(app)).toStrictEqual({ metadataUri: 'ipfs://ok', deadline: 2_000n })
  })
})

describe('decodeCreateArgs', () => {
  function args(
    overrides: {
      title?: Uint8Array
      metadataUri?: Uint8Array
      goal?: Uint8Array
      deadline?: Uint8Array
      startsAt?: Uint8Array
      hardCap?: Uint8Array
    } = {},
  ): Uint8Array[] {
    const base = [
      new Uint8Array(8),
      overrides.title ?? new Uint8Array([0, 2, 0x68, 0x69]),
      overrides.metadataUri ?? new Uint8Array([0, 2, 0x69, 0x70]),
      overrides.goal ?? new Uint8Array([0, 0, 0, 0, 0, 0, 0, 1]),
      overrides.deadline ?? new Uint8Array([0, 0, 0, 0, 0, 0, 0, 2]),
    ]
    if (overrides.startsAt !== undefined || overrides.hardCap !== undefined) {
      base.push(overrides.startsAt ?? new Uint8Array(8))
    }
    if (overrides.hardCap !== undefined) {
      base.push(overrides.hardCap)
    }
    return base
  }

  it('decodes title, metadata uri, goal, deadline, and optional startsAt and hardCap', () => {
    expect(decodeCreateArgs(args())).toStrictEqual({ title: 'hi', metadataUri: 'ip', goal: 1n, deadline: 2n, startsAt: 0n, hardCap: 0n })
    expect(
      decodeCreateArgs(args({ startsAt: new Uint8Array([0, 0, 0, 0, 0, 0, 0, 3]), hardCap: new Uint8Array([0, 0, 0, 0, 0, 0, 0, 4]) })),
    ).toStrictEqual({
      title: 'hi',
      metadataUri: 'ip',
      goal: 1n,
      deadline: 2n,
      startsAt: 3n,
      hardCap: 4n,
    })
  })

  it('falls back to empty values when a dynamic argument has no length prefix', () => {
    expect(decodeCreateArgs(args({ title: new Uint8Array([0]) }))).toStrictEqual({
      title: '',
      metadataUri: '',
      goal: 0n,
      deadline: 0n,
      startsAt: 0n,
      hardCap: 0n,
    })
  })

  it('falls back to empty values when a dynamic argument is truncated', () => {
    expect(decodeCreateArgs(args({ title: new Uint8Array([0, 5, 0x68]) }))).toStrictEqual({
      title: '',
      metadataUri: '',
      goal: 0n,
      deadline: 0n,
      startsAt: 0n,
      hardCap: 0n,
    })
  })

  it('falls back to empty values when a uint64 argument is not eight bytes', () => {
    expect(decodeCreateArgs(args({ goal: new Uint8Array(7) }))).toStrictEqual({
      title: '',
      metadataUri: '',
      goal: 0n,
      deadline: 0n,
      startsAt: 0n,
      hardCap: 0n,
    })
    expect(decodeCreateArgs(args({ startsAt: new Uint8Array(7) }))).toStrictEqual({
      title: '',
      metadataUri: '',
      goal: 0n,
      deadline: 0n,
      startsAt: 0n,
      hardCap: 0n,
    })
    expect(decodeCreateArgs(args({ hardCap: new Uint8Array(7) }))).toStrictEqual({
      title: '',
      metadataUri: '',
      goal: 0n,
      deadline: 0n,
      startsAt: 0n,
      hardCap: 0n,
    })
  })

  it('falls back to empty values when an argument is missing', () => {
    expect(decodeCreateArgs([new Uint8Array(8)])).toStrictEqual({
      title: '',
      metadataUri: '',
      goal: 0n,
      deadline: 0n,
      startsAt: 0n,
      hardCap: 0n,
    })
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

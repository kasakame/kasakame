import { MAX_TREE_SIZE } from '@kasakame/constants'
import algosdk from 'algosdk'
import assert from 'node:assert/strict'
import { describe, expect, it } from 'vitest'
import { appParams, campaignApp, kv, tealUint } from '../test/campaigns.js'
import type { CampaignHeader } from './index.js'
import { campaignFromApplication, campaignFromHeader, campaignStatus } from './index.js'

const ZERO_ADDRESS = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY5HFKQ'

const header = (overrides: Partial<CampaignHeader> = {}): CampaignHeader => ({
  id: 42n,
  creator: 'SENDER',
  title: 'T',
  metadataUri: 'M',
  goalMicroAlgos: 10n,
  deadlineSeconds: 1_000n,
  raisedMicroAlgos: 0n,
  status: 'open',
  deleted: false,
  ...overrides,
})

describe('campaignStatus', () => {
  it('returns open before the deadline', () => {
    expect(campaignStatus(header(), 500n)).toBe('open')
  })

  it('returns failed when past deadline and goal not met', () => {
    expect(campaignStatus(header({ deadlineSeconds: 500n, raisedMicroAlgos: 5n }), 1_000n)).toBe('failed')
  })

  it('returns successful when past deadline and goal met', () => {
    expect(campaignStatus(header({ deadlineSeconds: 500n, raisedMicroAlgos: 10n }), 1_000n)).toBe('successful')
  })

  it('returns successful when claimed before the deadline', () => {
    expect(campaignStatus(header({ status: 'claimed' }), 500n)).toBe('successful')
  })

  it('returns successful when claimed after the deadline', () => {
    expect(campaignStatus(header({ status: 'claimed', deadlineSeconds: 500n }), 1_000n)).toBe('successful')
  })

  it('returns failed for a settled-failed campaign before the deadline', () => {
    expect(campaignStatus(header({ status: 'failed' }), 500n)).toBe('failed')
  })

  it('returns failed for a cap-saturated campaign before the deadline', () => {
    expect(campaignStatus(header({ n: MAX_TREE_SIZE, raisedMicroAlgos: 5n }), 500n)).toBe('failed')
  })

  it('stays open at the cap when the goal is met', () => {
    expect(campaignStatus(header({ n: MAX_TREE_SIZE, raisedMicroAlgos: 10n }), 500n)).toBe('open')
  })

  it('returns failed for a deleted failed campaign before the deadline', () => {
    expect(campaignStatus(header({ status: 'failed', deleted: true }), 500n)).toBe('failed')
  })

  it('returns failed for a deleted campaign with open raw status before the deadline', () => {
    expect(campaignStatus(header({ status: 'open', deleted: true }), 500n)).toBe('failed')
  })
})

describe('campaignFromHeader', () => {
  it('carries the header fields and derives the display status', () => {
    expect(campaignFromHeader(header({ status: 'claimed', deleted: true }), 500n)).toStrictEqual({
      id: 42n,
      creator: 'SENDER',
      title: 'T',
      metadataUri: 'M',
      goalMicroAlgos: 10n,
      raisedMicroAlgos: 0n,
      deadlineSeconds: 1_000n,
      status: 'successful',
      claimed: true,
      deleted: true,
    })
  })

  it('does not mark a failed header as claimed', () => {
    expect(campaignFromHeader(header({ status: 'failed' }), 2_000n).claimed).toBe(false)
  })

  it('preserves startsAtSeconds when set on the header', () => {
    expect(campaignFromHeader(header({ startsAtSeconds: 750n }), 500n).startsAtSeconds).toBe(750n)
  })

  it('derives hardCapMicroAlgos and remainingCapacityMicroAlgos when capped', () => {
    const partial = campaignFromHeader(header({ hardCapMicroAlgos: 20n, raisedMicroAlgos: 7n }), 500n)
    expect(partial.hardCapMicroAlgos).toBe(20n)
    expect(partial.remainingCapacityMicroAlgos).toBe(13n)

    const full = campaignFromHeader(header({ hardCapMicroAlgos: 20n, raisedMicroAlgos: 20n }), 500n)
    expect(full.hardCapMicroAlgos).toBe(20n)
    expect(full.remainingCapacityMicroAlgos).toBe(0n)
  })
})

describe('campaignFromApplication', () => {
  it('maps an Application to a view model', () => {
    const vm = campaignFromApplication(campaignApp({ raised: 10_000_000n }), 3_000n, 250_000n)
    assert(vm !== undefined)
    expect(vm.id).toBe(42n)
    expect(vm.creator).toBe(ZERO_ADDRESS)
    expect(vm.title).toBe('My first novel')
    expect(vm.metadataUri).toBe('ipfs://QmExample')
    expect(vm.goalMicroAlgos).toBe(10_000_000n)
    expect(vm.raisedMicroAlgos).toBe(10_000_000n)
    expect(vm.deadlineSeconds).toBe(2_000n)
    expect(vm.status).toBe('successful')
    expect(vm.myPledgeMicroAlgos).toBe(250_000n)
  })

  it('includes startsAtSeconds and hardCap capacity when set on the application', () => {
    const app = campaignApp({ raised: 4_000_000n })
    app.params.globalState = [...(app.params.globalState ?? []), kv('startsAt', tealUint(1_500n)), kv('hardCap', tealUint(12_000_000n))]
    const vm = campaignFromApplication(app, 1_000n)
    assert(vm !== undefined)
    expect(vm.startsAtSeconds).toBe(1_500n)
    expect(vm.hardCapMicroAlgos).toBe(12_000_000n)
    expect(vm.remainingCapacityMicroAlgos).toBe(8_000_000n)
  })

  it('returns undefined when the campaign keys are incomplete', () => {
    const app = new algosdk.indexerModels.Application({
      id: 7n,
      params: appParams([kv('status', tealUint(0n))]),
    })
    expect(campaignFromApplication(app, 1_000n)).toBeUndefined()
  })

  it('maps stored status 1 (failed) to failed before the deadline', () => {
    const vm = campaignFromApplication(campaignApp({ status: 1n }), 1_000n)
    assert(vm !== undefined)
    expect(vm.status).toBe('failed')
    expect(vm.claimed).toBe(false)
  })

  it('maps a cap-saturated campaign to failed before the deadline', () => {
    const vm = campaignFromApplication(campaignApp({ n: MAX_TREE_SIZE }), 1_000n)
    assert(vm !== undefined)
    expect(vm.raisedMicroAlgos).toBeLessThan(vm.goalMicroAlgos)
    expect(vm.status).toBe('failed')
  })

  it('maps stored status 2 (claimed) to successful', () => {
    const vm = campaignFromApplication(campaignApp({ status: 2n }), 1_000n)
    assert(vm !== undefined)
    expect(vm.status).toBe('successful')
    expect(vm.claimed).toBe(true)
  })
})

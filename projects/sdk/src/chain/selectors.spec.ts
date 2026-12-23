import type { Arc56Contract } from '@algorandfoundation/algokit-utils/types/app-arc56'
import algosdk from 'algosdk'
import { describe, expect, it, vi } from 'vitest'
import { APP_SPEC as campaignSpec } from '../generated/CampaignClient.js'
import { APP_SPEC as vaultSpec } from '../generated/ClaimsVaultClient.js'
import { APP_SPEC as registrySpec } from '../generated/RegistryClient.js'
import {
  SELECTOR_ABORT,
  SELECTOR_CAMPAIGN_CLAIM,
  SELECTOR_CANCEL,
  SELECTOR_CREATE,
  SELECTOR_DELETE,
  SELECTOR_PLEDGE,
  SELECTOR_REFUND,
  SELECTOR_REGISTER,
  SELECTOR_VAULT_CREDIT,
  SELECTOR_VAULT_NOTIFY_DELETE,
  SELECTOR_VAULT_PAY_CLAIM,
  SELECTOR_VAULT_REFUND,
  selectorOf,
} from './selectors.js'

vi.unmock('../generated/CampaignClient.js')
vi.unmock('../generated/ClaimsVaultClient.js')
vi.unmock('../generated/RegistryClient.js')

/**
 * Compute an ARC-4 selector from the generated client's embedded ARC-56 method, not from a hand-written signature.
 *
 * @param spec Generated ARC-56 contract spec.
 * @param name Method name.
 * @returns The 4-byte selector as hex.
 */
function selectorFor(spec: Arc56Contract, name: string): string {
  const method = spec.methods.find((candidate) => candidate.name === name)
  if (!method) throw new Error(`missing ${name} in ${spec.name}`)
  const abiMethod = new algosdk.ABIMethod({
    name: method.name,
    args: method.args.map((arg) => ({ type: arg.type })),
    returns: { type: method.returns.type },
  })
  return Buffer.from(abiMethod.getSelector()).toString('hex')
}

describe('lifecycle selectors', () => {
  it('match the generated ARC-56 method signatures', () => {
    expect(selectorFor(campaignSpec, 'create')).toBe(SELECTOR_CREATE)
    expect(selectorFor(campaignSpec, 'pledge')).toBe(SELECTOR_PLEDGE)
    expect(selectorFor(campaignSpec, 'cancelPledge')).toBe(SELECTOR_CANCEL)
    expect(selectorFor(campaignSpec, 'refund')).toBe(SELECTOR_REFUND)
    expect(selectorFor(campaignSpec, 'claim')).toBe(SELECTOR_CAMPAIGN_CLAIM)
    expect(selectorFor(campaignSpec, 'abort')).toBe(SELECTOR_ABORT)
    expect(selectorFor(campaignSpec, 'delete')).toBe(SELECTOR_DELETE)
    expect(selectorFor(vaultSpec, 'credit')).toBe(SELECTOR_VAULT_CREDIT)
    expect(selectorFor(vaultSpec, 'refund')).toBe(SELECTOR_VAULT_REFUND)
    expect(selectorFor(vaultSpec, 'payClaim')).toBe(SELECTOR_VAULT_PAY_CLAIM)
    expect(selectorFor(vaultSpec, 'notifyDelete')).toBe(SELECTOR_VAULT_NOTIFY_DELETE)
    expect(selectorFor(registrySpec, 'register')).toBe(SELECTOR_REGISTER)
  })

  it('reads the selector prefix or returns undefined', () => {
    expect(selectorOf(undefined)).toBeUndefined()
    expect(selectorOf([])).toBeUndefined()
    expect(selectorOf([new Uint8Array([1, 2, 3])])).toBeUndefined()
    expect(selectorOf([new Uint8Array([0xaa, 0xbb, 0xcc, 0xdd, 0x01])])).toBe('aabbccdd')
  })
})

import assert from 'node:assert/strict'
import { describe, expect, it } from 'vitest'
import * as constants from './index.js'

const PINNED = {
  // Units and claim tree.
  MICRO_ALGOS_PER_ALGO: 1_000_000n,
  MAX_UINT64: 18_446_744_073_709_551_615n,
  MAX_TREE_SIZE: 524_287n,
  MAX_PATH_ELEMENTS: 36,
  ZERO_ROOT_HEX: '0000000000000000000000000000000000000000000000000000000000000000',
  LEAF_DOMAIN_HEX: '01',
  // Campaign bounds and durations.
  MIN_GOAL_MICRO_ALGOS: 100_000n,
  MAX_GOAL_MICRO_ALGOS: 10_000_000_000_000_000n,
  MIN_PLEDGE_MICRO_ALGOS: 100_000n,
  MAX_PLEDGE_MICRO_ALGOS: 10_000_000_000_000_000n,
  MAX_STATE_ENTRY_BYTES: 128,
  MAX_TITLE_BYTES: 123,
  MAX_METADATA_URI_BYTES: 117,
  SECONDS_PER_DAY: 86_400,
  MIN_CAMPAIGN_DURATION_SECONDS: 86_400,
  MAX_CAMPAIGN_DURATION_SECONDS: 15_552_000,
  MAX_CAMPAIGN_LEAD_SECONDS: 7_776_000,
  FINAL_DAY_SECONDS: 86_400,
  MIN_REFUND_WINDOW_SECONDS: 2_592_000,
  MAX_REFUND_WINDOW_SECONDS: 315_360_000,
  // Storage costs.
  BOX_MBR_BASE_MICRO_ALGOS: 2_500n,
  BOX_MBR_PER_BYTE_MICRO_ALGOS: 400n,
  REGISTER_DEPOSIT_MICRO_ALGOS: 18_900n,
  VAULT_BOX_MBR_MICRO_ALGOS: 32_100n,
  PLATFORM_STORAGE_RESERVE_MICRO_ALGOS: 1_000_000n,
  CAMPAIGN_APP_MBR_MICRO_ALGOS: 628_000n,
  CAMPAIGN_CREATE_CAPITAL_MICRO_ALGOS: 646_900n,
  CREATE_CAMPAIGN_MIN_BALANCE_MICRO_ALGOS: 660_000n,
  // Fees and group totals.
  FEE_MICRO_ALGOS: 1_000n,
  PLEDGE_FEE_HEADROOM_MICRO_ALGOS: 10_000n,
  CREDIT_EXTRA_INNERS: 1n,
  ABORT_EXTRA_INNERS: 1n,
  CLAIM_EXTRA_INNERS: 2n,
  DELETE_EXTRA_INNERS: 2n,
  UNREGISTER_EXTRA_INNERS: 1n,
  FEE_CREDIT_EXTRA_MICRO_ALGOS: 1_000n,
  FEE_ABORT_EXTRA_MICRO_ALGOS: 1_000n,
  FEE_CLAIM_EXTRA_MICRO_ALGOS: 2_000n,
  FEE_DELETE_EXTRA_MICRO_ALGOS: 2_000n,
  FEE_UNREGISTER_EXTRA_MICRO_ALGOS: 1_000n,
  CREDIT_FEE_MICRO_ALGOS: 2_000n,
  ABORT_FEE_MICRO_ALGOS: 2_000n,
  CLAIM_FEE_MICRO_ALGOS: 3_000n,
  DELETE_FEE_MICRO_ALGOS: 3_000n,
  UNREGISTER_FEE_MICRO_ALGOS: 2_000n,
  PLEDGE_GROUP_FEE_MICRO_ALGOS: 4_000n,
  REGISTER_GROUP_FEE_MICRO_ALGOS: 2_000n,
  CLEANUP_GROUP_FEE_MICRO_ALGOS: 5_000n,
  // OpUp budget.
  PLEDGE_PEAK_COST: 240,
  PLEDGE_BASE_COST: 400,
  SPEND_ELEMENT_COST: 250,
  SPEND_BASE_COST: 700,
  OPUP_BUDGET_PER_ITERATION: 700,
  OPUP_AVAILABLE_BUDGET: 1_000,
  OPUP_SPEND_NET_BUDGET: 670,
  SPEND_TOP_UP_OVERHEAD: 12,
  OPUP_ITERATION_SLACK: 10,
  // AVM program and app MBR inputs.
  APP_PAGE_BYTES: 2_048,
  MAX_EXTRA_PAGES: 3,
  ACCOUNT_BASE_MICRO_ALGOS: 100_000n,
  APP_MBR_BASE_MICRO_ALGOS: 100_000,
  APP_MBR_ENTRY_MICRO_ALGOS: 25_000,
  APP_MBR_BYTES_MICRO_ALGOS: 25_000,
  APP_MBR_UINT_MICRO_ALGOS: 3_500,
  APP_MBR_PAGE_MICRO_ALGOS: 100_000,
  // Protocol encodings.
  CAMPAIGN_STATUS_OPEN: 0n,
  CAMPAIGN_STATUS_FAILED: 1n,
  CAMPAIGN_STATUS_CLAIMED: 2n,
  VAULT_BOX_STATUS_OPEN_HEX: '01',
  VAULT_BOX_STATUS_FAILED_HEX: '02',
  VAULT_BOX_STATUS_CLAIMED_HEX: '03',
  VAULT_BOX_BYTES: 65,
  VAULT_BOX_PAID_IN_OFFSET: 0,
  VAULT_BOX_PAID_OUT_OFFSET: 8,
  VAULT_BOX_ROOT_OFFSET: 16,
  VAULT_BOX_N_OFFSET: 48,
  VAULT_BOX_STATUS_OFFSET: 56,
  VAULT_BOX_SETTLED_AT_OFFSET: 57,
  BOX_KEY_PREFIX_BYTES: 1,
  APP_ID_BYTES: 8,
  ADDRESS_BYTES: 32,
  VAULT_BOX_PREFIX: 'c',
  REGISTRY_BOX_PREFIX: 'r',
} satisfies Record<keyof typeof constants, bigint | number | string>

function isConstantName(value: string): value is keyof typeof constants {
  return value in constants
}

describe('constants', () => {
  it('exports exactly the pinned surface', () => {
    expect(Object.keys(constants).sort((left, right) => left.localeCompare(right))).toStrictEqual(
      Object.keys(PINNED).sort((left, right) => left.localeCompare(right)),
    )
  })

  it.each(Object.keys(PINNED))('pins %s', (name) => {
    assert(isConstantName(name))
    expect(constants[name]).toBe(PINNED[name])
  })
})

describe('derived values', () => {
  it('derives the spend path cap from the tree size', () => {
    const maxDepth = constants.MAX_TREE_SIZE.toString(2).length
    expect(constants.MAX_PATH_ELEMENTS).toBe(2 * (maxDepth - 1))
  })

  it('sizes the title and URI caps from the state entry cap', () => {
    expect(constants.MAX_TITLE_BYTES).toBe(constants.MAX_STATE_ENTRY_BYTES - 'title'.length)
    expect(constants.MAX_METADATA_URI_BYTES).toBe(constants.MAX_STATE_ENTRY_BYTES - 'metadataUri'.length)
  })

  it('derives the create capital from the app MBR and Registry deposit', () => {
    expect(constants.CAMPAIGN_CREATE_CAPITAL_MICRO_ALGOS).toBe(
      constants.CAMPAIGN_APP_MBR_MICRO_ALGOS + constants.REGISTER_DEPOSIT_MICRO_ALGOS,
    )
    expect(constants.CREATE_CAMPAIGN_MIN_BALANCE_MICRO_ALGOS).toBeGreaterThan(constants.CAMPAIGN_CREATE_CAPITAL_MICRO_ALGOS)
  })

  it('keeps the pledge fee headroom above the group fee', () => {
    expect(constants.PLEDGE_FEE_HEADROOM_MICRO_ALGOS).toBeGreaterThanOrEqual(constants.PLEDGE_GROUP_FEE_MICRO_ALGOS)
  })

  it('keeps the goal and pledge bounds at the ALGO supply', () => {
    expect(constants.MIN_GOAL_MICRO_ALGOS).toBe(constants.MIN_PLEDGE_MICRO_ALGOS)
    expect(constants.MAX_GOAL_MICRO_ALGOS).toBe(constants.MAX_PLEDGE_MICRO_ALGOS)
    expect(constants.MAX_GOAL_MICRO_ALGOS).toBeLessThanOrEqual(constants.MAX_UINT64)
  })

  it('derives the registration deposit from the box MBR', () => {
    const keyAndValueBytes = constants.BOX_KEY_PREFIX_BYTES + constants.APP_ID_BYTES + constants.ADDRESS_BYTES
    expect(constants.REGISTER_DEPOSIT_MICRO_ALGOS).toBe(
      constants.BOX_MBR_BASE_MICRO_ALGOS + constants.BOX_MBR_PER_BYTE_MICRO_ALGOS * BigInt(keyAndValueBytes),
    )
  })

  it('derives the vault box MBR from its key and value bytes', () => {
    const boxBytes = constants.BOX_KEY_PREFIX_BYTES + constants.APP_ID_BYTES + constants.VAULT_BOX_BYTES
    expect(constants.VAULT_BOX_MBR_MICRO_ALGOS).toBe(
      constants.BOX_MBR_BASE_MICRO_ALGOS + constants.BOX_MBR_PER_BYTE_MICRO_ALGOS * BigInt(boxBytes),
    )
  })

  it('derives every call fee from the outer fee and inner count', () => {
    expect(constants.FEE_CREDIT_EXTRA_MICRO_ALGOS).toBe(constants.CREDIT_EXTRA_INNERS * constants.FEE_MICRO_ALGOS)
    expect(constants.FEE_CLAIM_EXTRA_MICRO_ALGOS).toBe(constants.CLAIM_EXTRA_INNERS * constants.FEE_MICRO_ALGOS)
    expect(constants.FEE_DELETE_EXTRA_MICRO_ALGOS).toBe(constants.DELETE_EXTRA_INNERS * constants.FEE_MICRO_ALGOS)
    expect(constants.FEE_UNREGISTER_EXTRA_MICRO_ALGOS).toBe(constants.UNREGISTER_EXTRA_INNERS * constants.FEE_MICRO_ALGOS)
    expect(constants.CREDIT_FEE_MICRO_ALGOS).toBe(constants.FEE_MICRO_ALGOS + constants.FEE_CREDIT_EXTRA_MICRO_ALGOS)
    expect(constants.CLAIM_FEE_MICRO_ALGOS).toBe(constants.FEE_MICRO_ALGOS + constants.FEE_CLAIM_EXTRA_MICRO_ALGOS)
    expect(constants.DELETE_FEE_MICRO_ALGOS).toBe(constants.FEE_MICRO_ALGOS + constants.FEE_DELETE_EXTRA_MICRO_ALGOS)
    expect(constants.UNREGISTER_FEE_MICRO_ALGOS).toBe(constants.FEE_MICRO_ALGOS + constants.FEE_UNREGISTER_EXTRA_MICRO_ALGOS)
  })

  it('derives the group fees from the call fees', () => {
    expect(constants.PLEDGE_GROUP_FEE_MICRO_ALGOS).toBe(2n * constants.FEE_MICRO_ALGOS + constants.CREDIT_FEE_MICRO_ALGOS)
    expect(constants.REGISTER_GROUP_FEE_MICRO_ALGOS).toBe(2n * constants.FEE_MICRO_ALGOS)
    expect(constants.CLEANUP_GROUP_FEE_MICRO_ALGOS).toBe(constants.UNREGISTER_FEE_MICRO_ALGOS + constants.DELETE_FEE_MICRO_ALGOS)
  })

  it('packs the vault box without gaps', () => {
    expect(constants.VAULT_BOX_PAID_OUT_OFFSET).toBe(constants.VAULT_BOX_PAID_IN_OFFSET + 8)
    expect(constants.VAULT_BOX_ROOT_OFFSET).toBe(constants.VAULT_BOX_PAID_OUT_OFFSET + 8)
    expect(constants.VAULT_BOX_N_OFFSET).toBe(constants.VAULT_BOX_ROOT_OFFSET + constants.ADDRESS_BYTES)
    expect(constants.VAULT_BOX_STATUS_OFFSET).toBe(constants.VAULT_BOX_N_OFFSET + 8)
    expect(constants.VAULT_BOX_SETTLED_AT_OFFSET).toBe(constants.VAULT_BOX_STATUS_OFFSET + 1)
    expect(constants.VAULT_BOX_BYTES).toBe(constants.VAULT_BOX_SETTLED_AT_OFFSET + 8)
  })
})

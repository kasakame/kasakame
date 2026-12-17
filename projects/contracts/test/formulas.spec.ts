import {
  ADDRESS_BYTES,
  APP_ID_BYTES,
  APP_MBR_BASE_MICRO_ALGOS,
  APP_MBR_BYTES_MICRO_ALGOS,
  APP_MBR_ENTRY_MICRO_ALGOS,
  APP_MBR_PAGE_MICRO_ALGOS,
  APP_MBR_UINT_MICRO_ALGOS,
  APP_PAGE_BYTES,
  BOX_KEY_PREFIX_BYTES,
  BOX_MBR_BASE_MICRO_ALGOS,
  BOX_MBR_PER_BYTE_MICRO_ALGOS,
  CLAIM_EXTRA_INNERS,
  CLAIM_FEE_MICRO_ALGOS,
  CLEANUP_GROUP_FEE_MICRO_ALGOS,
  CREDIT_EXTRA_INNERS,
  CREDIT_FEE_MICRO_ALGOS,
  DELETE_EXTRA_INNERS,
  DELETE_FEE_MICRO_ALGOS,
  FEE_MICRO_ALGOS,
  MAX_EXTRA_PAGES,
  MAX_TREE_SIZE,
  OPUP_AVAILABLE_BUDGET,
  OPUP_BUDGET_PER_ITERATION,
  OPUP_ITERATION_SLACK,
  OPUP_SPEND_NET_BUDGET,
  PLATFORM_STORAGE_RESERVE_MICRO_ALGOS,
  PLEDGE_BASE_COST,
  PLEDGE_GROUP_FEE_MICRO_ALGOS,
  PLEDGE_PEAK_COST,
  REGISTER_DEPOSIT_MICRO_ALGOS,
  REGISTER_GROUP_FEE_MICRO_ALGOS,
  SPEND_BASE_COST,
  SPEND_ELEMENT_COST,
  SPEND_TOP_UP_OVERHEAD,
  UNREGISTER_EXTRA_INNERS,
  UNREGISTER_FEE_MICRO_ALGOS,
  VAULT_BOX_BYTES,
  VAULT_BOX_MBR_MICRO_ALGOS,
} from '@kasakame/constants'
import { selectorOf } from '@kasakame/utils/testing'
import { describe, expect, it } from 'vitest'
import { SELECTORS, pledgeExtraFee, spendExtraFee, spendFee } from './utils/campaign'

/** Pins the shared helper formulas and selectors; the spend fee assumes no prelude budget, so it never underfunds. */
describe('contract LocalNet helpers', () => {
  it('computes pledge OpUp takes from the frontier width', () => {
    expect(FEE_MICRO_ALGOS).toStrictEqual(1_000n)
    expect(pledgeExtraFee(0)).toStrictEqual(0n)
    expect(pledgeExtraFee(1)).toStrictEqual(0n)
    expect(pledgeExtraFee(2)).toStrictEqual(0n)
    expect(pledgeExtraFee(3)).toStrictEqual(1_000n)
    expect(pledgeExtraFee(7)).toStrictEqual(2_000n)
    // Net-budget sizing adds a take at these peak counts where the gross 700-op divisor stopped one short.
    expect(pledgeExtraFee(11)).toStrictEqual(4_000n)
    expect(pledgeExtraFee(14)).toStrictEqual(5_000n)
    expect(pledgeExtraFee(19)).toStrictEqual(6_000n)
  })

  it('computes spend OpUp takes from the path shape and payout inners', () => {
    const smallPath = { siblings: [], top: null, lower: ['00'] }
    expect(spendExtraFee(smallPath, 2)).toStrictEqual(4_000n)
    expect(spendExtraFee(smallPath, 1)).toStrictEqual(3_000n)
    expect(spendFee(smallPath, 2)).toStrictEqual(5_000n)
    expect(spendFee(smallPath, 1)).toStrictEqual(4_000n)

    // The 2^19 - 1 cap, leaf 0: r = c = 18; the zero-headroom fee funds 15 takes, so 2 payouts + 15 = 17 fees.
    const capPath = { siblings: Array<string>(18).fill('00'), top: null, lower: Array<string>(18).fill('00') }
    expect(spendExtraFee(capPath, 2)).toStrictEqual(17_000n)
    expect(spendExtraFee(capPath, 1)).toStrictEqual(16_000n)
  })

  it('derives the registration deposit and vault box MBR from the ledger inputs', () => {
    const registerBytes = BOX_KEY_PREFIX_BYTES + APP_ID_BYTES + ADDRESS_BYTES
    const vaultBytes = BOX_KEY_PREFIX_BYTES + APP_ID_BYTES + VAULT_BOX_BYTES
    expect(BOX_MBR_BASE_MICRO_ALGOS + BOX_MBR_PER_BYTE_MICRO_ALGOS * BigInt(registerBytes)).toStrictEqual(REGISTER_DEPOSIT_MICRO_ALGOS)
    expect(BOX_MBR_BASE_MICRO_ALGOS + BOX_MBR_PER_BYTE_MICRO_ALGOS * BigInt(vaultBytes)).toStrictEqual(VAULT_BOX_MBR_MICRO_ALGOS)
  })

  it('pins the current fees, opcode budgets, and sizes', () => {
    expect({
      feeMicroAlgos: FEE_MICRO_ALGOS,
      creditExtraInners: CREDIT_EXTRA_INNERS,
      claimExtraInners: CLAIM_EXTRA_INNERS,
      deleteExtraInners: DELETE_EXTRA_INNERS,
      unregisterExtraInners: UNREGISTER_EXTRA_INNERS,
      creditFeeMicroAlgos: CREDIT_FEE_MICRO_ALGOS,
      claimFeeMicroAlgos: CLAIM_FEE_MICRO_ALGOS,
      deleteFeeMicroAlgos: DELETE_FEE_MICRO_ALGOS,
      unregisterFeeMicroAlgos: UNREGISTER_FEE_MICRO_ALGOS,
      pledgeGroupFeeMicroAlgos: PLEDGE_GROUP_FEE_MICRO_ALGOS,
      registerGroupFeeMicroAlgos: REGISTER_GROUP_FEE_MICRO_ALGOS,
      cleanupGroupFeeMicroAlgos: CLEANUP_GROUP_FEE_MICRO_ALGOS,
      pledgePeakCost: PLEDGE_PEAK_COST,
      pledgeBaseCost: PLEDGE_BASE_COST,
      spendElementCost: SPEND_ELEMENT_COST,
      spendBaseCost: SPEND_BASE_COST,
      opupBudgetPerIteration: OPUP_BUDGET_PER_ITERATION,
      opupAvailableBudget: OPUP_AVAILABLE_BUDGET,
      opupSpendNetBudget: OPUP_SPEND_NET_BUDGET,
      spendTopUpOverhead: SPEND_TOP_UP_OVERHEAD,
      opupIterationSlack: OPUP_ITERATION_SLACK,
      boxMbrBaseMicroAlgos: BOX_MBR_BASE_MICRO_ALGOS,
      boxMbrPerByteMicroAlgos: BOX_MBR_PER_BYTE_MICRO_ALGOS,
      registerDepositMicroAlgos: REGISTER_DEPOSIT_MICRO_ALGOS,
      vaultBoxMbrMicroAlgos: VAULT_BOX_MBR_MICRO_ALGOS,
      platformStorageReserveMicroAlgos: PLATFORM_STORAGE_RESERVE_MICRO_ALGOS,
      appMbrBaseMicroAlgos: APP_MBR_BASE_MICRO_ALGOS,
      appMbrEntryMicroAlgos: APP_MBR_ENTRY_MICRO_ALGOS,
      appMbrBytesMicroAlgos: APP_MBR_BYTES_MICRO_ALGOS,
      appMbrUintMicroAlgos: APP_MBR_UINT_MICRO_ALGOS,
      appMbrPageMicroAlgos: APP_MBR_PAGE_MICRO_ALGOS,
      appPageBytes: APP_PAGE_BYTES,
      maxExtraPages: MAX_EXTRA_PAGES,
      addressBytes: ADDRESS_BYTES,
      appIdBytes: APP_ID_BYTES,
      boxKeyPrefixBytes: BOX_KEY_PREFIX_BYTES,
      vaultBoxBytes: VAULT_BOX_BYTES,
      maxTreeSize: MAX_TREE_SIZE,
    }).toStrictEqual({
      feeMicroAlgos: 1_000n,
      creditExtraInners: 1n,
      claimExtraInners: 2n,
      deleteExtraInners: 2n,
      unregisterExtraInners: 1n,
      creditFeeMicroAlgos: 2_000n,
      claimFeeMicroAlgos: 3_000n,
      deleteFeeMicroAlgos: 3_000n,
      unregisterFeeMicroAlgos: 2_000n,
      pledgeGroupFeeMicroAlgos: 4_000n,
      registerGroupFeeMicroAlgos: 2_000n,
      cleanupGroupFeeMicroAlgos: 5_000n,
      pledgePeakCost: 240,
      pledgeBaseCost: 400,
      spendElementCost: 250,
      spendBaseCost: 700,
      opupBudgetPerIteration: 700,
      opupAvailableBudget: 1_000,
      opupSpendNetBudget: 670,
      spendTopUpOverhead: 12,
      opupIterationSlack: 10,
      boxMbrBaseMicroAlgos: 2_500n,
      boxMbrPerByteMicroAlgos: 400n,
      registerDepositMicroAlgos: 18_900n,
      vaultBoxMbrMicroAlgos: 32_100n,
      platformStorageReserveMicroAlgos: 1_000_000n,
      appMbrBaseMicroAlgos: 100_000,
      appMbrEntryMicroAlgos: 25_000,
      appMbrBytesMicroAlgos: 25_000,
      appMbrUintMicroAlgos: 3_500,
      appMbrPageMicroAlgos: 100_000,
      appPageBytes: 2_048,
      maxExtraPages: 3,
      addressBytes: 32,
      appIdBytes: 8,
      boxKeyPrefixBytes: 1,
      vaultBoxBytes: 65,
      maxTreeSize: 524_287n,
    })
  })

  it('pins the embedded selectors', () => {
    expect(SELECTORS).toStrictEqual({
      payBack: 'b0e0eedf',
      payClaim: 'f8c4e0cb',
      settle: '09200848',
      notifyDelete: '87060e1d',
      credit: '8027a4bb',
      pledge: 'a4030bd2',
      cancelPledge: '75eeee52',
      refund: 'c5254a4a',
      vaultRefund: '283adcab',
      delete: '24378d3c',
      isRegistered: '716a3d0e',
    })
    expect(selectorOf('payBack(uint64,address,uint64)void')).toStrictEqual(SELECTORS.payBack)
  })
})

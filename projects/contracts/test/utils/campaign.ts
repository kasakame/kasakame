import { microAlgos } from '@algorandfoundation/algokit-utils'
import type { AppClient } from '@algorandfoundation/algokit-utils/types/app-client'
import {
  ABORT_FEE_MICRO_ALGOS,
  CLAIM_FEE_MICRO_ALGOS,
  FEE_ABORT_EXTRA_MICRO_ALGOS,
  FEE_MICRO_ALGOS,
  MICRO_ALGOS_PER_ALGO,
  OPUP_AVAILABLE_BUDGET,
  OPUP_ITERATION_SLACK,
  OPUP_SPEND_NET_BUDGET,
  PLEDGE_BASE_COST,
  PLEDGE_GROUP_FEE_MICRO_ALGOS,
  PLEDGE_PEAK_COST,
  SPEND_BASE_COST,
  SPEND_ELEMENT_COST,
  SPEND_TOP_UP_OVERHEAD,
  VAULT_BOX_MBR_MICRO_ALGOS,
} from '@kasakame/constants'
import { accountInfo, addrHex, base32ToBytes, concatHex, registrationBoxRef, selectorOf, vaultBoxRef } from '@kasakame/utils/testing'
import { ABIMethod } from 'algosdk'
import { expect } from 'vitest'
import { CONTRACT_ARTIFACTS } from './contract-budgets'
import { measureEnabled, recordMeasurement } from './measure'
import type { ClaimTreeOracle, OraclePath } from './oracle'
import type { ContractStack } from './platform'
import { campaignBox, campaignBoxExists, campaignState } from './state'

/** Default campaign goal for lifecycle tests. */
export const DEFAULT_GOAL = 10n * MICRO_ALGOS_PER_ALGO
/** Campaign app MBR from the pinned size budget. */
export const CAMPAIGN_MBR = BigInt(CONTRACT_ARTIFACTS.campaign.appMbr)
/** ClaimsVault app MBR from the pinned size budget. */
export const VAULT_MBR = BigInt(CONTRACT_ARTIFACTS.claimsvault.appMbr)
/** Registry app MBR from the pinned size budget. */
export const REGISTRY_MBR = BigInt(CONTRACT_ARTIFACTS.registry.appMbr)

/** Selectors embedded in the contract bytecode and used by the integration tests. */
export const SELECTORS = {
  payBack: selectorOf('payBack(uint64,address,uint64)void'),
  payClaim: selectorOf('payClaim(uint64)void'),
  settle: selectorOf('settle(uint64,byte[],uint64)void'),
  notifyDelete: selectorOf('notifyDelete(uint64)void'),
  credit: selectorOf('credit(uint64,uint64)void'),
  pledge: selectorOf('pledge(pay,byte[])void'),
  cancelPledge: selectorOf('cancelPledge(uint64,uint64,byte[32],byte[])void'),
  refund: selectorOf('refund(uint64,uint64,byte[32],byte[])void'),
  vaultRefund: selectorOf('refund(uint64,uint64,uint64,byte[32],byte[])void'),
  delete: selectorOf('delete()void'),
  isRegistered: selectorOf('isRegistered(uint64)bool'),
} as const

/**
 * Extra fee for a pledge at the current tree size (mirrors the SDK's `pledgeOpUpIterations` and the contract).
 *
 * @param peaks Frontier peak count (popcount of N).
 * @returns The extra fee in microAlgos.
 */
export function pledgeExtraFee(peaks: number): bigint {
  const required = peaks * PLEDGE_PEAK_COST + PLEDGE_BASE_COST
  const iterations = Math.max(0, Math.ceil((required + OPUP_ITERATION_SLACK - OPUP_AVAILABLE_BUDGET) / OPUP_SPEND_NET_BUDGET))
  return BigInt(iterations) * FEE_MICRO_ALGOS
}

/**
 * Extra fee for a spend: payout inners plus OpUp takes sized from the path-length bound, never underfunding.
 *
 * @param path The oracle path for the leaf.
 * @param payoutInners 2 on the campaign path (`payBack` + payment), 1 on the vault path.
 * @returns The extra fee in microAlgos.
 */
export function spendExtraFee(path: OraclePath, payoutInners: 1 | 2): bigint {
  const pathElements = path.siblings.length + path.lower.length + (path.top === null ? 0 : 1)
  const required = pathElements * SPEND_ELEMENT_COST + SPEND_BASE_COST
  const iterations = Math.max(0, Math.ceil((required + SPEND_TOP_UP_OVERHEAD) / OPUP_SPEND_NET_BUDGET))
  return BigInt(payoutInners + iterations) * FEE_MICRO_ALGOS
}

/**
 * Total fee for a spend, including the outer call.
 *
 * @param path The oracle path for the leaf.
 * @param payoutInners 2 on the campaign path, 1 on the vault path.
 * @returns The total fee in microAlgos.
 */
export function spendFee(path: OraclePath, payoutInners: 1 | 2): bigint {
  return FEE_MICRO_ALGOS + spendExtraFee(path, payoutInners)
}

/**
 * Pledge through the real `[pay, campaign.pledge, vault.credit]` group, asserting state, box, and ledger.
 *
 * @param stack The deployed stack.
 * @param appClient The campaign client.
 * @param appId The campaign app id.
 * @param backerAddr The backer's address.
 * @param amount Pledge amount in microAlgos.
 * @param oracle The campaign's reference tree.
 * @returns The confirmed payment TxID (hex).
 */
export async function pledge(
  stack: ContractStack,
  appClient: AppClient,
  appId: bigint,
  backerAddr: string,
  amount: bigint,
  oracle: ClaimTreeOracle,
): Promise<string> {
  const backerBefore = await accountInfo(stack.algorand, backerAddr)
  const vaultBefore = await accountInfo(stack.algorand, stack.vault.address)
  const hadBox = await campaignBoxExists(stack.vault.client, appId)
  const front = oracle.frontier()
  const extraFee = pledgeExtraFee(front.peaks.length)
  const buildGroup = async () => {
    const pay = await stack.algorand.createTransaction.payment({
      sender: backerAddr,
      receiver: stack.vault.address,
      amount: microAlgos(amount),
    })
    const group = stack.algorand.send.newGroup()
    // Passing `pay` as a method arg pulls it into the group; never also addTransaction it (the composer does not dedupe).
    group.addAppCallMethodCall({
      appId,
      method: ABIMethod.fromSignature('pledge(pay,byte[])void'),
      args: [pay, concatHex(front.peaks)],
      sender: backerAddr,
      ...(extraFee > 0n ? { extraFee: microAlgos(extraFee) } : {}),
    })
    group.addAppCallMethodCall({
      appId: stack.vault.appId,
      method: ABIMethod.fromSignature('credit(uint64,uint64)void'),
      args: [appId, amount],
      sender: backerAddr,
      appReferences: [stack.registry.appId],
      boxReferences: [vaultBoxRef(stack.vault.appId, appId), registrationBoxRef(stack.registry.appId, appId)],
      extraFee: microAlgos(FEE_MICRO_ALGOS),
    })
    return group
  }
  if (measureEnabled()) {
    const simulation = await (await buildGroup()).simulate({ allowUnnamedResources: true, skipSignatures: true })
    recordMeasurement(hadBox ? 'pledge-later' : 'pledge-first', simulation.simulateResponse, {
      takes: Number(extraFee / FEE_MICRO_ALGOS),
      appCalls: hadBox ? 2 : 3,
      feeMicroAlgos: PLEDGE_GROUP_FEE_MICRO_ALGOS + extraFee,
    })
  }
  const composer = await buildGroup()
  const result = await composer.send({ suppressLog: true })
  const [payTxid] = result.txIds
  if (payTxid === undefined) throw new Error('pledge group returned no payment TxID')
  const txidHex = Buffer.from(base32ToBytes(payTxid)).toString('hex')

  const backerAfter = await accountInfo(stack.algorand, backerAddr)
  const vaultAfter = await accountInfo(stack.algorand, stack.vault.address)
  expect(backerBefore.balance - backerAfter.balance - amount).toStrictEqual(PLEDGE_GROUP_FEE_MICRO_ALGOS + extraFee)
  expect(backerAfter.minBalance).toStrictEqual(backerBefore.minBalance)
  expect(vaultAfter.balance - vaultBefore.balance).toStrictEqual(amount)
  expect(vaultAfter.minBalance - vaultBefore.minBalance).toStrictEqual(hadBox ? 0n : VAULT_BOX_MBR_MICRO_ALGOS)

  const exp = oracle.append(addrHex(backerAddr), amount, txidHex)
  const st = await campaignState(appClient)
  expect(st.n).toStrictEqual(BigInt(exp.n))
  expect(st.root).toStrictEqual(exp.root)
  expect(st.raised).toStrictEqual(exp.raised)
  const box = await campaignBox(stack.vault.client, appId)
  expect(box.paidIn - box.paidOut).toStrictEqual(exp.raised)
  return txidHex
}

/** The campaign spend entry points. */
export type SpendMethod = 'cancelPledge(uint64,uint64,byte[32],byte[])void' | 'refund(uint64,uint64,byte[32],byte[])void'

/** Options for the spend helpers. */
export interface SpendOptions {
  /** Pinned number of OpUp inner transactions; asserted when set (LocalNet boundary regression guard). */
  expectedTakes?: number | undefined
}

interface PendingInnerTxn {
  innerTxns?: unknown[]
}

/**
 * Count OpUp takes from a simulated group and record the budgets for the cost report.
 *
 * @param composer The built spend group.
 * @param label The report scenario label.
 * @param meta The app-call count and group fee.
 * @param meta.appCalls The app-call count.
 * @param meta.feeMicroAlgos The group fee in microAlgos.
 * @returns The OpUp take count.
 */
async function simulatedTakeCount(
  composer: ReturnType<ContractStack['algorand']['newGroup']>,
  label: string,
  meta: { appCalls: number; feeMicroAlgos: bigint },
): Promise<number> {
  const simulation = await composer.simulate({ allowUnnamedResources: true, skipSignatures: true })
  const last = simulation.simulateResponse.txnGroups[0]?.txnResults.at(-1)?.txnResult as PendingInnerTxn | undefined
  const takes = Math.max(0, (last?.innerTxns?.length ?? 1) - 1)
  recordMeasurement(label, simulation.simulateResponse, { takes, ...meta })
  return takes
}

/**
 * Spend a leaf through the campaign (`cancelPledge`/`refund`), asserting state, box, and ledger.
 *
 * @param stack The deployed stack.
 * @param appClient The campaign client.
 * @param appId The campaign app id.
 * @param backerAddr The leaf owner.
 * @param k Leaf position.
 * @param amount Pledged amount committed by the leaf.
 * @param txidHex Pledge payment TxID (hex).
 * @param method Which spend entry point to exercise.
 * @param oracle The campaign's reference tree.
 * @param options Spend options.
 * @returns The OpUp take count.
 */
export async function spendCampaign(
  stack: ContractStack,
  appClient: AppClient,
  appId: bigint,
  backerAddr: string,
  k: number,
  amount: bigint,
  txidHex: string,
  method: SpendMethod,
  oracle: ClaimTreeOracle,
  options: SpendOptions = {},
): Promise<number> {
  const backerBefore = await accountInfo(stack.algorand, backerAddr)
  const vaultBefore = await accountInfo(stack.algorand, stack.vault.address)
  const path = oracle.path(k)
  const blob = concatHex([...path.siblings, ...(path.top === null ? [] : [path.top]), ...path.lower])
  const composer = stack.algorand.newGroup()
  composer.addAppCallMethodCall({
    appId,
    method: ABIMethod.fromSignature(method),
    args: [BigInt(k), amount, Buffer.from(txidHex, 'hex'), blob],
    sender: backerAddr,
    appReferences: [stack.vault.appId],
    boxReferences: [vaultBoxRef(stack.vault.appId, appId)],
    extraFee: microAlgos(spendExtraFee(path, 2)),
  })
  const takes = await simulatedTakeCount(composer, method.startsWith('cancelPledge') ? 'campaign-cancel' : 'campaign-refund', {
    appCalls: 2,
    feeMicroAlgos: spendFee(path, 2),
  })
  await composer.send({ suppressLog: true })
  if (options.expectedTakes !== undefined) expect(takes).toStrictEqual(options.expectedTakes)
  const backerAfter = await accountInfo(stack.algorand, backerAddr)
  const vaultAfter = await accountInfo(stack.algorand, stack.vault.address)
  expect(backerAfter.balance - backerBefore.balance).toStrictEqual(amount - spendFee(path, 2))
  expect(backerAfter.minBalance).toStrictEqual(backerBefore.minBalance)
  expect(vaultBefore.balance - vaultAfter.balance).toStrictEqual(amount)
  expect(vaultAfter.minBalance).toStrictEqual(vaultBefore.minBalance)

  const exp = oracle.spend(k, amount)
  const st = await campaignState(appClient)
  expect(st.n).toStrictEqual(BigInt(exp.n))
  expect(st.root).toStrictEqual(exp.root)
  expect(st.raised).toStrictEqual(exp.raised)
  const box = await campaignBox(stack.vault.client, appId)
  expect(box.paidOut).toStrictEqual(box.paidIn - exp.raised)
  return takes
}

/**
 * Refund straight from the vault after settlement, asserting state, box, and ledger.
 *
 * @param stack The deployed stack.
 * @param appId The campaign app id.
 * @param backerAddr The leaf owner.
 * @param k Leaf position.
 * @param amount Pledged amount committed by the leaf.
 * @param txidHex Pledge payment TxID (hex).
 * @param oracle The campaign's reference tree.
 * @param options Spend options.
 * @returns The OpUp take count.
 */
export async function spendVault(
  stack: ContractStack,
  appId: bigint,
  backerAddr: string,
  k: number,
  amount: bigint,
  txidHex: string,
  oracle: ClaimTreeOracle,
  options: SpendOptions = {},
): Promise<number> {
  const backerBefore = await accountInfo(stack.algorand, backerAddr)
  const vaultBefore = await accountInfo(stack.algorand, stack.vault.address)
  const path = oracle.path(k)
  const blob = concatHex([...path.siblings, ...(path.top === null ? [] : [path.top]), ...path.lower])
  const composer = stack.algorand.newGroup()
  composer.addAppCallMethodCall({
    appId: stack.vault.appId,
    method: ABIMethod.fromSignature('refund(uint64,uint64,uint64,byte[32],byte[])void'),
    args: [appId, BigInt(k), amount, Buffer.from(txidHex, 'hex'), blob],
    sender: backerAddr,
    boxReferences: [vaultBoxRef(stack.vault.appId, appId)],
    extraFee: microAlgos(spendExtraFee(path, 1)),
  })
  const takes = await simulatedTakeCount(composer, 'vault-refund', { appCalls: 1, feeMicroAlgos: spendFee(path, 1) })
  await composer.send({ suppressLog: true })
  if (options.expectedTakes !== undefined) expect(takes).toStrictEqual(options.expectedTakes)
  const backerAfter = await accountInfo(stack.algorand, backerAddr)
  const vaultAfter = await accountInfo(stack.algorand, stack.vault.address)
  expect(backerAfter.balance - backerBefore.balance).toStrictEqual(amount - spendFee(path, 1))
  expect(backerAfter.minBalance).toStrictEqual(backerBefore.minBalance)
  expect(vaultBefore.balance - vaultAfter.balance).toStrictEqual(amount)
  expect(vaultAfter.minBalance).toStrictEqual(vaultBefore.minBalance)

  const exp = oracle.spend(k, amount)
  const box = await campaignBox(stack.vault.client, appId)
  expect(box.root).toStrictEqual(exp.root)
  expect(box.paidOut).toStrictEqual(box.paidIn - exp.raised)
  return takes
}

/**
 * Claim through the campaign (inner `payClaim` app call + payment).
 *
 * @param stack The deployed stack.
 * @param appId The campaign app id.
 * @param creatorAddr The campaign creator.
 */
export async function claimCampaign(stack: ContractStack, appId: bigint, creatorAddr: string): Promise<void> {
  const composer = stack.algorand.send.newGroup()
  composer.addAppCallMethodCall({
    appId,
    method: ABIMethod.fromSignature('claim()void'),
    args: [],
    sender: creatorAddr,
    appReferences: [stack.vault.appId],
    boxReferences: [vaultBoxRef(stack.vault.appId, appId)],
    extraFee: microAlgos(2n * FEE_MICRO_ALGOS),
  })
  if (measureEnabled()) {
    const simulation = await composer.simulate({ allowUnnamedResources: true, skipSignatures: true })
    recordMeasurement('claim', simulation.simulateResponse, { takes: 0, appCalls: 2, feeMicroAlgos: CLAIM_FEE_MICRO_ALGOS })
  }
  await composer.send({ suppressLog: true })
}

/**
 * Abort an open campaign early as its creator (inner `settle` app call on the vault).
 *
 * @param stack The deployed stack.
 * @param appId The campaign app id.
 * @param creatorAddr The campaign creator.
 */
export async function abortCampaign(stack: ContractStack, appId: bigint, creatorAddr: string): Promise<void> {
  const composer = stack.algorand.send.newGroup()
  composer.addAppCallMethodCall({
    appId,
    method: ABIMethod.fromSignature('abort()void'),
    args: [],
    sender: creatorAddr,
    appReferences: [stack.vault.appId],
    boxReferences: [vaultBoxRef(stack.vault.appId, appId)],
    extraFee: microAlgos(FEE_ABORT_EXTRA_MICRO_ALGOS),
  })
  if (measureEnabled()) {
    const simulation = await composer.simulate({ allowUnnamedResources: true, skipSignatures: true })
    recordMeasurement('abort', simulation.simulateResponse, { takes: 0, appCalls: 2, feeMicroAlgos: ABORT_FEE_MICRO_ALGOS })
  }
  await composer.send({ suppressLog: true })
}

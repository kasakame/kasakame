import type { AlgorandClient } from '@algorandfoundation/algokit-utils'
import { VAULT_BOX_SETTLED_AT_OFFSET } from '@kasakame/constants'
import type { TransactionSigner } from 'algosdk'
import algosdk from 'algosdk'
import type { Mock } from 'vitest'
import { vi } from 'vitest'
import { setSdkLogger } from '../runtime/log.js'
import { chainMocks, fakeAlgorand, resetChainMocks } from '../test/chain.js'
import { resetGeneratedMocks } from '../test/generated.js'
import { loggerMock } from '../test/logger.js'
import { configureTestSdk } from '../test/sdk.js'

function mock(): Mock<(...args: unknown[]) => unknown> {
  return vi.fn<(...args: unknown[]) => unknown>()
}

export { loggerMock }

export {
  appSpecMock,
  campaignBoxValueMock,
  campaignClientAlgorandMock,
  campaignClientModule,
  campaignProgramHashMock,
  paramsCampaignRefundMock,
  paramsCreditMock,
  paramsPledgeMock,
  paramsUnregisterMock,
  paramsVaultRefundMock,
  refundWindowMock,
  registryClientIdMock,
  registryClientModule,
  registryGetAllMock,
  registryVaultMock,
  sendAbortMock,
  sendCancelPledgeMock,
  sendClaimMock,
  sendCreateMock,
  sendDeleteMock,
  sendFinalizeMock,
  sendRegisterMock,
  sendReleaseClaimedMock,
  sendSettleOpenMock,
  sendUnregisterMock,
  sweepTargetMock,
  vaultClientAlgorandMock,
  vaultClientModule,
  vaultGetAllMock,
  vaultRegistryMock,
} from '../test/generated.js'

export const paymentMock = chainMocks.payment
export const getSuggestedParamsMock = chainMocks.getSuggestedParams
export const composerAddMock = chainMocks.composerAdd
export const composerBuildMock = chainMocks.composerBuild
export const composerSendMock = chainMocks.composerSend
export const setSignerMock = chainMocks.setSigner

export const loadTreeMock = mock()
export const clearTreeCacheMock = mock()
export const frontierMock = mock()
export const pathBlobMock = mock()

/** Configure the SDK without a Registry and keep the shared logger. */
export function configureNoRegistry(): void {
  configureTestSdk({ registryAppId: 0n })
  setSdkLogger(loggerMock)
}

/**
 * Configure the SDK with two indexer clients so a test can rotate between them.
 *
 * @returns The first and fallback fake clients.
 */
export function configureTwoClientSdk(): { first: AlgorandClient; second: AlgorandClient } {
  const first = fakeAlgorand()
  const second = fakeAlgorand()
  configureTestSdk({ algorand: first, indexerClients: [first, second] })
  setSdkLogger(loggerMock)
  return { first, second }
}

export const session = {
  address: 'ADDRESS',
  // eslint-disable-next-line no-restricted-syntax, @typescript-eslint/no-unsafe-type-assertion -- partial TransactionSigner fake for transaction assembly.
  signer: (() => new Uint8Array()) as unknown as TransactionSigner,
}

// The real app-account address of the configured vault (app id 2002).
export const VAULT_APP_ADDRESS = algosdk.getApplicationAddress(2002n).toString()

/**
 * A packed vault box with the given inflow/outflow totals.
 *
 * @param paidIn Total inflows in microAlgos.
 * @param paidOut Total outflows in microAlgos.
 * @param status Vault box status byte (1 Open, 2 Failed, 3 Claimed).
 * @param settledAt Settlement timestamp in seconds.
 * @returns The 65-byte vault box.
 */
export function vaultBox(paidIn: bigint, paidOut: bigint, status = 0, settledAt = 0n): Uint8Array {
  const box = new Uint8Array(65)
  const view = new DataView(box.buffer)
  view.setBigUint64(0, paidIn)
  view.setBigUint64(8, paidOut)
  view.setBigUint64(VAULT_BOX_SETTLED_AT_OFFSET, settledAt)
  box[56] = status
  return box
}

/** Reset every transaction mock to its default happy-path value. */
export function resetMocks(): void {
  resetChainMocks()
  resetGeneratedMocks()
  chainMocks.algodBlock.mockResolvedValue({ block: { header: { timestamp: 0n } } })
  loadTreeMock.mockResolvedValue({ leaves: Array.from({ length: 4 }, () => new Uint8Array(32)), raised: 0n })
  frontierMock.mockReturnValue(new Uint8Array())
  pathBlobMock.mockReturnValue(new Uint8Array())
}

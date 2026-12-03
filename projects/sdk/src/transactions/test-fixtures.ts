import type { TransactionSigner } from 'algosdk'
import algosdk from 'algosdk'
import type { Mock } from 'vitest'
import { vi } from 'vitest'
import { chainMocks, resetChainMocks } from '../test/chain.js'
import { resetGeneratedMocks } from '../test/generated.js'

function mock(): Mock<(...args: unknown[]) => unknown> {
  return vi.fn<(...args: unknown[]) => unknown>()
}

export {
  appSpecMock,
  campaignBoxValueMock,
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
  vaultClientModule,
  vaultRegistryMock,
} from '../test/generated.js'

export { loggerMock } from '../test/logger.js'

export const paymentMock = chainMocks.payment
export const getSuggestedParamsMock = chainMocks.getSuggestedParams
export const composerAddMock = chainMocks.composerAdd
export const composerBuildMock = chainMocks.composerBuild
export const composerSendMock = chainMocks.composerSend
export const setSignerMock = chainMocks.setSigner

export const waitForIndexerRoundMock = mock()
export const waitForIndexerCatchUpMock = mock()
export const fetchChainTimestampMock = mock()
export const loadTreeMock = mock()
export const clearTreeCacheMock = mock()
export const frontierMock = mock()
export const pathBlobMock = mock()
export const registryAppIdMock = mock()

export const runtimeConfigModule = {
  getSdkConfig: () => ({
    algorand: {
      createTransaction: { payment: paymentMock },
      getSuggestedParams: (...args: unknown[]) => getSuggestedParamsMock(...args),
      send: {
        newGroup: () => ({
          addAppCallMethodCall: (...args: unknown[]) => composerAddMock(...args),
          build: composerBuildMock,
          send: composerSendMock,
        }),
      },
      account: { setSigner: (...args: unknown[]) => setSignerMock(...args) },
    },
    registryAppId: registryAppIdMock(),
    vaultAppId: 2002n,
  }),
}

export const runtimeIndexerModule = {
  waitForIndexerRound: (...args: unknown[]) => waitForIndexerRoundMock(...args),
  waitForIndexerCatchUp: (...args: unknown[]) => waitForIndexerCatchUpMock(...args),
  waitForIndexerCatchUpBestEffort: async (...args: unknown[]) => {
    try {
      await waitForIndexerCatchUpMock(...args)
      // eslint-disable-next-line no-restricted-syntax -- the write is confirmed; the next read retries.
    } catch {
      // The write is confirmed; the next read retries.
    }
  },
}

export const runtimeClockModule = {
  fetchChainTimestamp: (...args: unknown[]) => fetchChainTimestampMock(...args),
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
 * @returns The 65-byte vault box.
 */
export function vaultBox(paidIn: bigint, paidOut: bigint, status = 0): Uint8Array {
  const box = new Uint8Array(65)
  const view = new DataView(box.buffer)
  view.setBigUint64(0, paidIn)
  view.setBigUint64(8, paidOut)
  box[56] = status
  return box
}

/** Reset every transaction mock to its default happy-path value. */
export function resetMocks(): void {
  resetChainMocks()
  resetGeneratedMocks()
  waitForIndexerRoundMock.mockResolvedValue(undefined)
  waitForIndexerCatchUpMock.mockResolvedValue(undefined)
  fetchChainTimestampMock.mockResolvedValue(0n)
  loadTreeMock.mockResolvedValue({ leaves: Array.from({ length: 4 }, () => new Uint8Array(32)), raised: 0n })
  frontierMock.mockReturnValue(new Uint8Array())
  pathBlobMock.mockReturnValue(new Uint8Array())
  registryAppIdMock.mockReturnValue(1001n)
}

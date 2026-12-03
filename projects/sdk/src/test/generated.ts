import { programHash } from '@kasakame/utils'
import type { Mock } from 'vitest'
import { vi } from 'vitest'

function mock(): Mock<(...args: unknown[]) => unknown> {
  return vi.fn<(...args: unknown[]) => unknown>()
}

type CallMock = Mock<(call: Record<string, unknown>) => unknown>

function callMock(): CallMock {
  return vi.fn<(call: Record<string, unknown>) => unknown>()
}

export const sendCreateMock = mock()
export const sendRegisterMock = mock()
export const sendUnregisterMock = mock()
export const sendClaimMock = callMock()
export const sendCancelPledgeMock = callMock()
export const sendDeleteMock = mock()
export const sendFinalizeMock = callMock()
export const sendReleaseClaimedMock = callMock()
export const sendSettleOpenMock = callMock()
export const paramsPledgeMock = callMock()
export const paramsCreditMock = mock()
export const paramsCampaignRefundMock = callMock()
export const paramsVaultRefundMock = callMock()
export const paramsUnregisterMock = callMock()
export const campaignBoxValueMock = mock()
export const refundWindowMock = mock()
export const sweepTargetMock = mock()
export const vaultRegistryMock = mock()
export const registryClientIdMock = mock()
export const registeredValueMock = mock()
export const campaignProgramHashMock = vi.fn<() => Uint8Array | undefined>()

export const appSpecMock: { name: string; byteCode?: { approval: string; clear: string } } = {
  name: 'Campaign',
  byteCode: { approval: 'AA==', clear: 'AQ==' },
}

export const campaignClientModule = {
  APP_SPEC: appSpecMock,
  CampaignClient: class {
    appAddress = 'ESCROWADDRESS'
    params = {
      pledge: (call: Record<string, unknown>) => paramsPledgeMock(call),
      cancelPledge: (call: Record<string, unknown>) => paramsPledgeMock(call),
      refund: (call: Record<string, unknown>) => paramsCampaignRefundMock(call),
      claim: (call: Record<string, unknown>) => paramsPledgeMock(call),
      delete: { delete: (call: Record<string, unknown>) => paramsPledgeMock(call) },
    }
    send = {
      claim: sendClaimMock,
      cancelPledge: sendCancelPledgeMock,
      delete: { delete: sendDeleteMock },
    }
  },
  CampaignFactory: class {
    send = { create: { create: sendCreateMock } }
  },
}

export const vaultClientModule = {
  ClaimsVaultClient: class {
    appAddress = 'VAULTADDRESS'
    params = {
      credit: (...args: unknown[]) => paramsCreditMock(...args),
      refund: (call: Record<string, unknown>) => paramsVaultRefundMock(call),
    }
    send = {
      settleOpen: sendSettleOpenMock,
      finalize: sendFinalizeMock,
      releaseClaimed: sendReleaseClaimedMock,
    }
    state = {
      box: { campaignBox: { value: (...args: unknown[]) => campaignBoxValueMock(...args) } },
      global: {
        registry: (...args: unknown[]) => vaultRegistryMock(...args),
        refundWindow: (...args: unknown[]) => refundWindowMock(...args),
        sweepTarget: (...args: unknown[]) => sweepTargetMock(...args),
      },
    }
  },
}

export const registryClientModule = {
  RegistryClient: class {
    appAddress = 'REGISTRYADDRESS'
    constructor(params?: { appId?: bigint }) {
      registryClientIdMock(params?.appId)
    }
    params = {
      unregister: (call: Record<string, unknown>) => paramsUnregisterMock(call),
    }
    send = {
      register: sendRegisterMock,
      unregister: sendUnregisterMock,
    }
    state = {
      box: { registered: { value: (...args: unknown[]) => registeredValueMock(...args) } },
      global: {
        campaignProgramHash: () =>
          Promise.resolve(campaignProgramHashMock()).then((value: Uint8Array | undefined) => ({
            asByteArray: () => value,
          })),
      },
    }
  },
}

/** Reset the generated-client fakes to their happy-path values. */
export function resetGeneratedMocks(): void {
  for (const entry of [
    campaignBoxValueMock,
    campaignProgramHashMock,
    paramsCampaignRefundMock,
    paramsCreditMock,
    paramsPledgeMock,
    paramsUnregisterMock,
    paramsVaultRefundMock,
    refundWindowMock,
    registeredValueMock,
    registryClientIdMock,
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
    vaultRegistryMock,
  ]) {
    entry.mockReset()
  }
  campaignProgramHashMock.mockReturnValue(programHash(new Uint8Array([0]), new Uint8Array([1])))
  appSpecMock.byteCode = { approval: 'AA==', clear: 'AQ==' }
  campaignBoxValueMock.mockResolvedValue(new Uint8Array(65))
  refundWindowMock.mockResolvedValue(63_072_000n)
  sweepTargetMock.mockResolvedValue('SWEEP')
  vaultRegistryMock.mockResolvedValue(1001n)
  paramsPledgeMock.mockResolvedValue({ pledge: 'params' })
  paramsCreditMock.mockResolvedValue({ credit: 'params' })
  paramsCampaignRefundMock.mockResolvedValue({ refund: 'params' })
  paramsVaultRefundMock.mockResolvedValue({ refund: 'params' })
  paramsUnregisterMock.mockResolvedValue({ unregister: 'params' })
  sendCreateMock.mockResolvedValue({
    result: { appId: 9n, appAddress: { toString: () => 'ESCROW' }, txIds: ['CREATE'], confirmation: { confirmedRound: 99n } },
  })
  for (const sendMock of [
    sendRegisterMock,
    sendUnregisterMock,
    sendClaimMock,
    sendCancelPledgeMock,
    sendDeleteMock,
    sendSettleOpenMock,
    sendFinalizeMock,
    sendReleaseClaimedMock,
  ]) {
    sendMock.mockResolvedValue({ confirmation: { confirmedRound: 99n }, txIds: ['CLIENT'] })
  }
}

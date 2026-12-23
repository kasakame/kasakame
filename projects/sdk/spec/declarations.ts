import type {
  ContractMethodRef,
  LookupErrorCode,
  NetworkErrorCode,
  RegistryErrorCode,
  SdkErrorCode,
  SessionErrorCode,
  StateErrorCode,
  ValidationErrorCode,
  WalletErrorCode,
} from '../src/codes.js'
import {
  contractErrorsForMethods,
  LOOKUP_CODES,
  NETWORK_CODES,
  REGISTRY_CODES,
  SESSION_CODES,
  STATE_CODES,
  VALIDATION_CODES,
  WALLET_CODES,
} from '../src/codes.js'
import type { SdkOperation, SdkOperationEntry } from '../src/operations.js'

/** Operation-specific error codes by family. */
export interface OperationErrors {
  validation?: readonly ValidationErrorCode[]
  lookup?: readonly LookupErrorCode[]
  state?: readonly StateErrorCode[]
  registry?: readonly RegistryErrorCode[]
  wallet?: readonly WalletErrorCode[]
  session?: readonly SessionErrorCode[]
  network?: readonly NetworkErrorCode[]
}

/** Canonical family order for collection, docs, and tests. */
export const OPERATION_ERROR_FAMILIES = [
  'validation',
  'lookup',
  'state',
  'registry',
  'wallet',
  'session',
  'network',
] as const satisfies readonly (keyof OperationErrors)[]

/** Codes every operation can produce, declared once. */
export const UNIVERSAL_OPERATION_ERRORS = {
  validation: [VALIDATION_CODES.sdkNotConfigured],
  network: [NETWORK_CODES.unreachable, NETWORK_CODES.timeout, NETWORK_CODES.rateLimited, NETWORK_CODES.serverError],
} as const satisfies OperationErrors

/** Codes every write operation can produce, declared once. */
export const WRITE_OPERATION_ERRORS = {
  wallet: [WALLET_CODES.rejected, WALLET_CODES.dismissed],
  session: [SESSION_CODES.notInitialized, SESSION_CODES.expired, SESSION_CODES.disconnected, SESSION_CODES.noSigner],
} as const satisfies OperationErrors

/** Flat universal codes, in family order. */
export const UNIVERSAL_OPERATION_ERROR_CODES: readonly SdkErrorCode[] = [
  ...UNIVERSAL_OPERATION_ERRORS.validation,
  ...UNIVERSAL_OPERATION_ERRORS.network,
]

/** Flat write-only codes, in family order. */
export const WRITE_OPERATION_ERROR_CODES: readonly SdkErrorCode[] = [...WRITE_OPERATION_ERRORS.wallet, ...WRITE_OPERATION_ERRORS.session]

/** Spec-only declarations for one operation. */
export interface OperationSpec {
  errors: OperationErrors
  contract: readonly ContractMethodRef[]
}

/** Declared errors and contract methods for every operation. */
export const OPERATION_SPECS = {
  createCampaign: {
    errors: {
      validation: [VALIDATION_CODES.missingBytecode],
      registry: [REGISTRY_CODES.hashMismatch, REGISTRY_CODES.vaultMismatch],
    },
    contract: [
      ['Campaign', 'create'],
      ['Registry', 'register'],
    ],
  },
  registerCampaign: {
    errors: {},
    contract: [['Registry', 'register']],
  },
  verifyDeployment: {
    errors: {
      validation: [VALIDATION_CODES.missingBytecode],
      registry: [REGISTRY_CODES.hashMismatch, REGISTRY_CODES.vaultMismatch],
    },
    contract: [],
  },
  pledge: {
    errors: { state: [STATE_CODES.missingRegistry, STATE_CODES.missingRefundWindow, STATE_CODES.missingSweepTarget] },
    contract: [
      ['Campaign', 'pledge'],
      ['ClaimsVault', 'credit'],
    ],
  },
  cancelPledge: {
    errors: {},
    contract: [
      ['Campaign', 'cancelPledge'],
      ['ClaimsVault', 'payBack'],
    ],
  },
  refund: {
    errors: {
      state: [STATE_CODES.invalidBox],
    },
    contract: [
      ['Campaign', 'refund'],
      ['ClaimsVault', 'payBack'],
      ['ClaimsVault', 'refund'],
    ],
  },
  claim: {
    errors: {},
    contract: [
      ['Campaign', 'claim'],
      ['ClaimsVault', 'payClaim'],
    ],
  },
  abortCampaign: {
    errors: {},
    contract: [
      ['Campaign', 'abort'],
      ['ClaimsVault', 'settle'],
    ],
  },
  deleteCampaign: {
    errors: {
      state: [STATE_CODES.missingRegistry, STATE_CODES.missingRefundWindow, STATE_CODES.missingSweepTarget],
    },
    contract: [
      ['Registry', 'unregister'],
      ['Campaign', 'delete'],
      ['ClaimsVault', 'settle'],
      ['ClaimsVault', 'notifyDelete'],
    ],
  },
  settleOpen: {
    errors: {},
    contract: [['ClaimsVault', 'settleOpen']],
  },
  releaseClaimed: {
    errors: {},
    contract: [['ClaimsVault', 'releaseClaimed']],
  },
  finalize: {
    errors: {
      state: [STATE_CODES.invalidBox],
    },
    contract: [['ClaimsVault', 'finalize']],
  },
  fetchChainTimestamp: {
    errors: {},
    contract: [],
  },
  fetchCampaignHeader: {
    errors: {
      lookup: [LOOKUP_CODES.campaignNotFound, LOOKUP_CODES.campaignNotIndexed],
      state: [STATE_CODES.invalidBox],
    },
    contract: [],
  },
  fetchCampaign: {
    errors: {
      lookup: [LOOKUP_CODES.campaignNotFound, LOOKUP_CODES.campaignNotIndexed, LOOKUP_CODES.notACampaign],
      state: [STATE_CODES.invalidBox],
    },
    contract: [],
  },
  listCampaigns: {
    errors: {
      state: [STATE_CODES.invalidBox],
    },
    contract: [],
  },
  fetchMyLeaves: {
    errors: {},
    contract: [],
  },
  fetchMyPledgeTotal: {
    errors: {},
    contract: [],
  },
  fetchMyPledges: {
    errors: {},
    contract: [],
  },
  loadTree: {
    errors: {},
    contract: [],
  },
  fetchPledges: {
    errors: {},
    contract: [],
  },
  fetchSpends: {
    errors: {},
    contract: [],
  },
  fetchVaultBox: {
    errors: {
      lookup: [LOOKUP_CODES.vaultBoxMissing],
      state: [STATE_CODES.invalidBox],
    },
    contract: [],
  },
  fetchVaultConfig: {
    errors: {
      state: [STATE_CODES.missingRegistry, STATE_CODES.missingRefundWindow, STATE_CODES.missingSweepTarget],
    },
    contract: [],
  },
  fetchRegisteredCampaignIds: {
    errors: {},
    contract: [],
  },
  fetchCampaignIds: {
    errors: {},
    contract: [],
  },
  isRegistered: {
    errors: {},
    contract: [],
  },
} as const satisfies Record<SdkOperation, OperationSpec>

/** Every operation classified as an operation role. */
export const OPERATION_ROLES = {
  createCampaign: 'operation',
  registerCampaign: 'operation',
  verifyDeployment: 'operation',
  pledge: 'operation',
  cancelPledge: 'operation',
  refund: 'operation',
  claim: 'operation',
  abortCampaign: 'operation',
  deleteCampaign: 'operation',
  settleOpen: 'operation',
  releaseClaimed: 'operation',
  finalize: 'operation',
  fetchChainTimestamp: 'operation',
  fetchCampaignHeader: 'operation',
  fetchCampaign: 'operation',
  listCampaigns: 'operation',
  fetchMyLeaves: 'operation',
  fetchMyPledgeTotal: 'operation',
  fetchMyPledges: 'operation',
  loadTree: 'operation',
  fetchPledges: 'operation',
  fetchSpends: 'operation',
  fetchVaultBox: 'operation',
  fetchVaultConfig: 'operation',
  fetchRegisteredCampaignIds: 'operation',
  fetchCampaignIds: 'operation',
  isRegistered: 'operation',
} as const

/**
 * Every code an operation can produce, including the universal families.
 *
 * @param operation The public operation.
 * @returns The sorted codes.
 */
export function operationErrorCodes(operation: SdkOperationEntry): readonly SdkErrorCode[] {
  const spec: OperationSpec = OPERATION_SPECS[operation.name]
  const codes: SdkErrorCode[] = [...UNIVERSAL_OPERATION_ERROR_CODES]
  if (operation.kind === 'write') codes.push(...WRITE_OPERATION_ERROR_CODES)
  codes.push(...contractErrorsForMethods(spec.contract))
  for (const family of OPERATION_ERROR_FAMILIES) {
    for (const code of spec.errors[family] ?? []) codes.push(code)
  }
  return [...new Set(codes)].sort((left, right) => left.localeCompare(right))
}

import type { OperationErrors, SdkErrorCode, SdkOperation } from './generated/metadata.js'
import { OPERATIONS, OPERATION_ERROR_FAMILIES, UNIVERSAL_OPERATION_ERROR_CODES, WRITE_OPERATION_ERROR_CODES } from './generated/metadata.js'

export {
  OPERATIONS,
  OPERATION_ERROR_FAMILIES,
  OPERATION_ROLES,
  UNIVERSAL_OPERATION_ERRORS,
  UNIVERSAL_OPERATION_ERROR_CODES,
  WRITE_OPERATION_ERRORS,
  WRITE_OPERATION_ERROR_CODES,
} from './generated/metadata.js'
export type {
  ContractMethod,
  ContractMethodRef,
  ContractName,
  OperationErrors,
  OperationEvent,
  OperationEvents,
  OperationKind,
  OperationValidationCode,
  SdkDeploymentEntry,
  SdkDeploymentOperation,
  SdkOperation,
  SdkOperationEntry,
  SdkReadEntry,
  SdkReadOperation,
  SdkRequestEntry,
  SdkRetryEntry,
  SdkSkipEntry,
  SdkWriteEntry,
  SdkWriteOperation,
} from './generated/metadata.js'
export * from './generated/operation-constants.js'

/**
 * Every code an operation can produce, including the universal families.
 *
 * @param operation The public operation.
 * @returns The sorted codes.
 */
export function operationErrorCodes(operation: SdkOperation): readonly SdkErrorCode[] {
  const { errors }: { errors: OperationErrors } = OPERATIONS[operation]
  const { kind } = OPERATIONS[operation]
  const codes: SdkErrorCode[] = [...UNIVERSAL_OPERATION_ERROR_CODES]
  if (kind === 'write') codes.push(...WRITE_OPERATION_ERROR_CODES)
  for (const family of OPERATION_ERROR_FAMILIES) {
    for (const code of errors[family] ?? []) codes.push(code)
  }
  return [...new Set(codes)].sort((left, right) => left.localeCompare(right))
}

import type { ContractErrorCode } from './generated/contract-errors.js'
import { CONTRACT_ERROR_CODES_BY_METHOD } from './generated/contract-errors.js'

const CODES_BY_METHOD: Record<string, Record<string, readonly ContractErrorCode[]>> = CONTRACT_ERROR_CODES_BY_METHOD

/** Contract names in the generated per-method error map. */
export type ContractName = keyof typeof CONTRACT_ERROR_CODES_BY_METHOD

/** ABI method names for one contract. */
export type ContractMethod<C extends ContractName> = keyof (typeof CONTRACT_ERROR_CODES_BY_METHOD)[C]

/** One contract and ABI method pair. */
export type ContractMethodRef = { [C in ContractName]: readonly [C, ContractMethod<C>] }[ContractName]

/* v8 ignore next -- typed contract and method names always exist in the generated map */
function codesFor(contract: string, method: string): readonly ContractErrorCode[] {
  return CODES_BY_METHOD[contract]?.[method] ?? []
}

/**
 * The generated codes for one ABI method.
 *
 * @param contract The contract name.
 * @param method The ABI method.
 * @returns The sorted contract codes.
 */
export function contractErrorsFor<C extends ContractName>(contract: C, method: ContractMethod<C>): readonly ContractErrorCode[] {
  return codesFor(contract, String(method))
}

/**
 * The union of the generated codes for several ABI methods, without duplicates.
 *
 * @param refs The contract and method pairs.
 * @returns The sorted contract codes.
 */
export function contractErrorsForMethods(refs: readonly ContractMethodRef[]): readonly ContractErrorCode[] {
  return [...new Set(refs.flatMap(([contract, method]) => codesFor(contract, method)))].sort()
}

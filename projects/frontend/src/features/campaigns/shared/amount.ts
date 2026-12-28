import { fetchSpendableBalance } from '../../../lib/algorand'
import { parseAlgoToMicroAlgos } from '../../../lib/format'

/** Contract bounds, balance requirement, and copy for one amount check. */
export interface AmountRules {
  /** Reject values below this. */
  min: bigint
  /** Copy for a value below the minimum. */
  minMessage: string
  /** Reject values above this. */
  max: bigint
  /** Copy for a value above the maximum. */
  maxMessage: string
  /** Copy for an unparseable value. */
  invalidMessage: string
  /** Spendable balance the wallet must hold for this amount. */
  requiredBalance: (microAlgos: bigint) => bigint
  /** Copy for an insufficient spendable balance. */
  shortfall: (required: bigint) => string
}

export interface AmountFailure {
  message: string
  invalid: boolean
}

/**
 * Parse an ALGO amount and check it against contract bounds and the spendable balance.
 *
 * @param value User-entered ALGO amount.
 * @param address Wallet address.
 * @param rules Bounds, balance requirement, and copy.
 * @returns The amount in microAlgos, or the user-facing failure.
 */
export async function validateAmount(value: string, address: string, rules: AmountRules): Promise<bigint | AmountFailure> {
  let microAlgos: bigint
  try {
    microAlgos = parseAlgoToMicroAlgos(value)
  } catch {
    return { message: rules.invalidMessage, invalid: true }
  }
  if (microAlgos < rules.min) return { message: rules.minMessage, invalid: true }
  if (microAlgos > rules.max) return { message: rules.maxMessage, invalid: true }
  let balance: bigint
  try {
    balance = await fetchSpendableBalance(address)
  } catch {
    return { message: 'Could not read your wallet balance. Check your connection and try again.', invalid: false }
  }
  const required = rules.requiredBalance(microAlgos)
  if (balance < required) return { message: rules.shortfall(required), invalid: false }
  return microAlgos
}

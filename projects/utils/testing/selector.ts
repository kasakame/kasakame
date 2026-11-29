import { createHash } from 'node:crypto'

// 4-byte selector as 8 hex characters.
const SELECTOR_HEX_LENGTH = 8

/**
 * Compute an ARC-4 method selector.
 *
 * @param signature An ARC-4 method signature.
 * @returns The 4-byte selector as hex.
 */
export function selectorOf(signature: string): string {
  return createHash('sha512-256').update(signature).digest('hex').slice(0, SELECTOR_HEX_LENGTH)
}

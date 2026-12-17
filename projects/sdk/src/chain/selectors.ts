// ARC-4 selectors of the methods the SDK replays from indexer history and routes on; `selectors.spec.ts` recomputes them from the generated clients' ARC-56 specs.
import { bytesToHex } from 'algosdk'

// ARC-4 selectors are 4 bytes.
const SELECTOR_BYTES = 4

/**
 * The ARC-4 selector at the head of an app call's arguments.
 *
 * @param args Application args, selector first.
 * @returns The selector hex, or undefined when absent.
 */
export function selectorOf(args: Uint8Array[] | undefined): string | undefined {
  const first = args?.[0]
  if (first === undefined || first.length < SELECTOR_BYTES) return undefined
  return bytesToHex(first.subarray(0, SELECTOR_BYTES))
}

/** Campaign `pledge(pay,byte[])void` selector. */
export const SELECTOR_PLEDGE = 'a4030bd2'

/** Campaign `cancelPledge(uint64,uint64,byte[32],byte[])void` selector. */
export const SELECTOR_CANCEL = '75eeee52'

/** Campaign `refund(uint64,uint64,byte[32],byte[])void` selector. */
export const SELECTOR_REFUND = 'c5254a4a'

/** Campaign `claim()void` selector. */
export const SELECTOR_CAMPAIGN_CLAIM = 'f1577726'

/** ClaimsVault `refund(uint64,uint64,uint64,byte[32],byte[])void` selector. */
export const SELECTOR_VAULT_REFUND = '283adcab'

/** ClaimsVault `payClaim(uint64)void` selector. */
export const SELECTOR_VAULT_PAY_CLAIM = 'f8c4e0cb'

/** ClaimsVault `notifyDelete(uint64)void` selector. */
export const SELECTOR_VAULT_NOTIFY_DELETE = '87060e1d'

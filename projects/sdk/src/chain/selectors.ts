// ARC-4 selectors for methods the SDK replays or routes on and for downstream lifecycle classification; `selectors.spec.ts` pins them to the generated clients' ARC-56 specs.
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

/** Campaign `create(uint64,byte[],byte[],uint64,uint64,uint64,uint64)void` selector. */
export const SELECTOR_CREATE = 'e33b9637'

/** Campaign `pledge(pay,byte[])void` selector. */
export const SELECTOR_PLEDGE = 'a4030bd2'

/** Campaign `cancelPledge(uint64,uint64,byte[32],byte[])void` selector. */
export const SELECTOR_CANCEL = '75eeee52'

/** Campaign `refund(uint64,uint64,byte[32],byte[])void` selector. */
export const SELECTOR_REFUND = 'c5254a4a'

/** Campaign `claim()void` selector. */
export const SELECTOR_CAMPAIGN_CLAIM = 'f1577726'

/** Campaign `abort()void` selector. */
export const SELECTOR_ABORT = '3441bbdf'

/** Campaign `delete()void` selector. */
export const SELECTOR_DELETE = '24378d3c'

/** ClaimsVault `credit(uint64,uint64)void` selector. */
export const SELECTOR_VAULT_CREDIT = '8027a4bb'

/** ClaimsVault `refund(uint64,uint64,uint64,byte[32],byte[])void` selector. */
export const SELECTOR_VAULT_REFUND = '283adcab'

/** ClaimsVault `payClaim(uint64)void` selector. */
export const SELECTOR_VAULT_PAY_CLAIM = 'f8c4e0cb'

/** ClaimsVault `notifyDelete(uint64)void` selector. */
export const SELECTOR_VAULT_NOTIFY_DELETE = '87060e1d'

/** Registry `register(uint64,pay)void` selector. */
export const SELECTOR_REGISTER = 'a64fe32b'

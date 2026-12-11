import type { WalletSession } from '@kasakame/sdk'

/** A signer session and the cleanup that releases its key material or transport. */
export interface SignerSession {
  wallet: WalletSession
  close: () => Promise<void> | void
}

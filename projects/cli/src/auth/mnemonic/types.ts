import type { WalletSession } from '@kasakame/sdk'

/** A mnemonic signer session and the cleanup that zeroes its secret key material. */
export interface MnemonicSession {
  wallet: WalletSession
  close: () => void
}

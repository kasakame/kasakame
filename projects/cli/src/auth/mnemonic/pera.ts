import { BIP32DerivationType, KeyContext, XHDWalletAPI, fromSeed } from '@algorandfoundation/xhd-wallet-api'
import { addressWithSignersFromRawEd25519Signer, encodeAddress, isValidAddress } from 'algosdk'
import { mnemonicToSeedSync, validateMnemonic } from 'bip39'
import type { SignerSession } from '../types.js'

const PERA_ACCOUNT_LIMIT = 50

interface PeraAccount {
  xhd: XHDWalletAPI
  rootKey: Uint8Array
  publicKey: Uint8Array
  account: number
  mode: BIP32DerivationType
}

function zeroRootKey(rootKey: Uint8Array): void {
  rootKey.fill(0)
}

// Same ARC-52 derivation as contracts/deploy/deployer.ts; both specs pin the shared @kasakame/utils/testing vector.
async function findPeraAccount(words: string, address: string): Promise<PeraAccount> {
  if (!isValidAddress(address)) {
    throw new Error(`Invalid address: ${address}`)
  }

  if (!validateMnemonic(words)) {
    throw new Error('Invalid 24-word Pera Universal Wallet mnemonic')
  }
  const seed = mnemonicToSeedSync(words, '')
  let rootKey: Uint8Array
  try {
    rootKey = fromSeed(seed)
  } finally {
    seed.fill(0)
  }
  try {
    const xhd = new XHDWalletAPI()
    for (const mode of [BIP32DerivationType.Peikert, BIP32DerivationType.Khovratovich]) {
      for (let account = 0; account < PERA_ACCOUNT_LIMIT; account++) {
        const publicKey = await xhd.keyGen(rootKey, KeyContext.Address, account, 0, mode)
        if (encodeAddress(publicKey) === address) return { xhd, rootKey, publicKey, account, mode }
      }
    }

    throw new Error(
      `No account in the 24-word mnemonic matches ${address} (checked ARC-52 Peikert/Khovratovich, accounts 0-${String(PERA_ACCOUNT_LIMIT - 1)}).`,
    )
  } catch (error) {
    zeroRootKey(rootKey)
    throw error
  }
}

/**
 * Verify a 24-word Pera Universal Wallet phrase controls an address, without building a transaction signer.
 *
 * @param words The 24-word BIP-39 phrase.
 * @param address The address the phrase must control.
 * @returns The matched address.
 */
export async function peraAddress(words: string, address: string): Promise<string> {
  const { rootKey } = await findPeraAccount(words, address)
  zeroRootKey(rootKey)
  return address
}

/**
 * Derive the account behind a 24-word Pera Universal Wallet phrase (BIP-39 HD, ARC-52), scanning both modes until one matches `address`.
 *
 * @param words The 24-word BIP-39 phrase.
 * @param address The address the phrase must control.
 * @returns The matched address, its transaction signer, and a cleanup that zeroes the root key.
 */
export async function peraSession(words: string, address: string): Promise<SignerSession> {
  const { xhd, rootKey, publicKey, account, mode } = await findPeraAccount(words, address)
  try {
    const { txnSigner } = addressWithSignersFromRawEd25519Signer({
      ed25519PublicKey: publicKey,
      ed25519Signer: (bytes) => xhd.signAlgoTransaction(rootKey, KeyContext.Address, account, 0, bytes, mode),
    })
    return {
      wallet: { address, signer: txnSigner },
      close: () => {
        zeroRootKey(rootKey)
      },
    }
  } catch (error) {
    zeroRootKey(rootKey)
    throw error
  }
}

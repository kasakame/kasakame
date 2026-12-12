import type { AlgorandClient } from '@algorandfoundation/algokit-utils'
import type * as XhdWalletApi from '@algorandfoundation/xhd-wallet-api'
import type { Address } from 'algosdk'
import { addressWithSignersFromRawEd25519Signer, encodeAddress } from 'algosdk'
import { mnemonicToSeedSync } from 'bip39'

type XhdWalletModule = typeof XhdWalletApi

// eslint-disable-next-line @typescript-eslint/no-implied-eval, no-new-func -- CommonJS downleveling turns dynamic imports into require, which cannot load this ESM-only package.
const nativeImport = new Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<XhdWalletModule>

async function loadXhdWallet(): Promise<XhdWalletModule> {
  try {
    return await import('@algorandfoundation/xhd-wallet-api')
  } catch {
    /* v8 ignore next - reached only when the commonjs deploy build rewrites the dynamic import to require; vitest loads the ESM import. */
    return await nativeImport('@algorandfoundation/xhd-wallet-api')
  }
}

// Keep in step with the CLI's normalizeMnemonic; the deployer reads the phrase from an env var.
function normalizeMnemonic(mnemonic: string): string {
  return mnemonic.trim().toLowerCase().split(/\s+/u).join(' ')
}

/**
 * Derives a Pera Universal Wallet account (BIP-39 HD, ARC-52); the xHD key signs raw Ed25519, not Algo25.
 *
 * @param mnemonic - the 24-word BIP-39 passphrase
 * @param expectedAddress - the address the passphrase must derive to
 * @returns the matching address, public key, and raw Ed25519 signer
 */
// Same ARC-52 derivation as the CLI's pera.ts; both specs pin the shared @kasakame/utils/testing vector.
export async function peraUniversalWalletAccount(
  mnemonic: string,
  expectedAddress: string,
): Promise<{ addr: string; publicKey: Uint8Array; rawSigner: (bytes: Uint8Array) => Promise<Uint8Array> }> {
  const { BIP32DerivationType, KeyContext, XHDWalletAPI, fromSeed } = await loadXhdWallet()
  const rootKey = fromSeed(Buffer.from(mnemonicToSeedSync(normalizeMnemonic(mnemonic), '')))
  const xhd = new XHDWalletAPI()
  for (const mode of [BIP32DerivationType.Peikert, BIP32DerivationType.Khovratovich]) {
    for (let account = 0; account < 50; account++) {
      const publicKey = await xhd.keyGen(rootKey, KeyContext.Address, account, 0, mode)
      if (encodeAddress(publicKey) !== expectedAddress) continue
      return {
        addr: expectedAddress,
        publicKey,
        rawSigner: (bytes) => xhd.signAlgoTransaction(rootKey, KeyContext.Address, account, 0, bytes, mode),
      }
    }
  }
  throw new Error(
    'No account in the 24-word DEPLOYER_MNEMONIC matches DEPLOYER_ADDRESS (checked ARC-52 Peikert/Khovratovich, accounts 0-49).',
  )
}

/**
 * Resolves the deployer: a funded `DEPLOYER` wallet on LocalNet, else `DEPLOYER_MNEMONIC` (+ `DEPLOYER_ADDRESS` for a Pera phrase).
 *
 * @param algorand - client whose account manager receives the derived signer
 * @returns the deployer address
 */
export async function resolveDeployerAccount(algorand: AlgorandClient): Promise<{ addr: Address }> {
  const mnemonic = process.env.DEPLOYER_MNEMONIC?.trim()
  if (mnemonic === undefined || mnemonic === '' || mnemonic.split(/\s+/u).length !== 24) {
    return algorand.account.fromEnvironment('DEPLOYER')
  }

  const expectedAddress = process.env.DEPLOYER_ADDRESS?.trim()
  if (expectedAddress === undefined || expectedAddress === '') {
    throw new Error('DEPLOYER_ADDRESS is required alongside a 24-word (Pera Universal Wallet) DEPLOYER_MNEMONIC.')
  }

  const { publicKey, rawSigner } = await peraUniversalWalletAccount(mnemonic, expectedAddress)
  const { address, txnSigner } = addressWithSignersFromRawEd25519Signer({
    ed25519PublicKey: publicKey,
    ed25519Signer: rawSigner,
  })
  algorand.account.setSigner(address, txnSigner)
  return { addr: address }
}

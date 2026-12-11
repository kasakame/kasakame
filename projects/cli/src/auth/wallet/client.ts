import type { IClientMeta, IWalletConnectSession } from '@perawallet/walletconnect'
import { WalletConnect } from '@perawallet/walletconnect'
import type { Transaction, TransactionSigner } from 'algosdk'
import { isValidAddress } from 'algosdk'
import { FileSessionStorage, defaultSessionStoragePath } from './storage.js'
import type { WalletSessionInfo } from './types.js'

/** Algorand chain id used by WalletConnect v1. */
export const ALGORAND_CHAIN_ID = 4160

const SIGN_TIMEOUT_MS = 120_000

const METADATA: IClientMeta = {
  name: 'kasakame CLI',
  description: 'Refund, withdraw, claim, and delete kasakame pledges and campaigns',
  url: 'https://kasakame.com',
  icons: [],
}

/**
 * Reject a promise after a timeout.
 *
 * @param promise The promise to bound.
 * @param timeoutMs Timeout in milliseconds.
 * @param message Timeout error message.
 * @returns The promise result.
 */
export async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(message))
    }, timeoutMs)
  })
  try {
    return await Promise.race([promise, timeout])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Create a WalletConnect client with the CLI metadata and file-backed session.
 *
 * @param bridge The WalletConnect bridge URL.
 * @param storagePath Optional session file path.
 * @returns The WalletConnect client.
 */
export function createConnector(bridge: string, storagePath: string | undefined): InstanceType<typeof WalletConnect> {
  return new WalletConnect({
    bridge,
    storage: new FileSessionStorage(storagePath ?? defaultSessionStoragePath()),
    clientMeta: METADATA,
  })
}

/**
 * Map a paired session to the wallet details the CLI needs.
 *
 * @param session Connected WalletConnect session.
 * @returns The address and wallet name.
 */
export function describeSession(session: IWalletConnectSession): WalletSessionInfo {
  if (session.chainId !== ALGORAND_CHAIN_ID) {
    throw new Error(`Wallet session is for chain ${String(session.chainId)}; expected Algorand TestNet (${String(ALGORAND_CHAIN_ID)})`)
  }
  const [address] = session.accounts
  if (address === undefined || !isValidAddress(address)) {
    throw new Error('Wallet session has no valid Algorand account')
  }
  return { address, walletName: session.peerMeta?.name ?? 'WalletConnect wallet' }
}

function decodeSignature(value: unknown): Uint8Array {
  if (typeof value === 'string') return new Uint8Array(Buffer.from(value, 'base64'))
  if (!Array.isArray(value) || !value.every((byte): byte is number => typeof byte === 'number')) {
    throw new Error('Wallet returned an unsupported signature payload')
  }
  return Uint8Array.from(value)
}

function orderSignatures(result: unknown, groupSize: number, indexesToSign: number[]): unknown[] {
  if (!Array.isArray(result)) return indexesToSign.length === 1 ? [result] : []
  const entries = result as unknown[]
  // Wallets return either one entry per group transaction or only the signed ones.
  if (entries.length === indexesToSign.length && entries.length < groupSize) return entries
  return indexesToSign.map((index) => entries[index])
}

/**
 * Create the transaction signer that forwards groups to the wallet.
 *
 * @param client Connected WalletConnect client.
 * @param address The signing account.
 * @returns The SDK transaction signer.
 */
export function createSigner(client: InstanceType<typeof WalletConnect>, address: string): TransactionSigner {
  return async (txnGroup: Transaction[], indexesToSign: number[]): Promise<Uint8Array[]> => {
    const toSign = new Set(indexesToSign)
    const walletTxns = txnGroup.map((txn, index) => {
      const encoded = Buffer.from(txn.toByte()).toString('base64')
      return toSign.has(index) && txn.sender.toString() === address ? { txn: encoded } : { txn: encoded, signers: [] }
    })

    const result = await withTimeout<unknown>(
      client.sendCustomRequest({ method: 'algo_signTxn', params: [walletTxns] }),
      SIGN_TIMEOUT_MS,
      'Timed out waiting for the wallet to sign',
    )
    const signatures = orderSignatures(result, txnGroup.length, indexesToSign)
    const signed = signatures.flatMap((value) => (value === null || value === undefined ? [] : [decodeSignature(value)]))
    if (signed.length !== indexesToSign.length) {
      throw new Error(`Wallet returned ${String(signed.length)} signatures for ${String(indexesToSign.length)} transactions`)
    }
    return signed
  }
}

import type { AlgorandClient } from '@algorandfoundation/algokit-utils'
import type { TransactionSigner, TransactionWithSigner } from 'algosdk'
import { APP_SPEC, CampaignClient, CampaignFactory } from '../generated/CampaignClient.js'
import { ClaimsVaultClient } from '../generated/ClaimsVaultClient.js'
import { RegistryClient } from '../generated/RegistryClient.js'
import { getSdkConfig } from '../runtime/config.js'

export { APP_SPEC, CampaignClient, CampaignFactory, ClaimsVaultClient, RegistryClient }

/** The connected wallet address and the signer write helpers use. */
export interface WalletSession {
  address: string
  signer: TransactionSigner
}

/** A transaction composer bound to the SDK Algorand client. */
export type TransactionComposer = ReturnType<AlgorandClient['newGroup']>

/**
 * Detach built transactions from their composer's group id so an external composer can regroup and sign them.
 *
 * @param transactions The built transactions.
 * @returns The same transactions, ready for `addTransaction`.
 */
export function withoutGroupId(transactions: TransactionWithSigner[]): TransactionWithSigner[] {
  for (const transaction of transactions) delete transaction.txn.group
  return transactions
}

/**
 * A campaign client bound to the session's sender and signer.
 *
 * @param appId Campaign application id.
 * @param session Wallet session holding the signer and address.
 * @param algorand Optional client for this build; defaults to the session's active client.
 * @returns The configured campaign client.
 */
export function campaignClientFor(appId: bigint, session: WalletSession, algorand?: AlgorandClient): CampaignClient {
  return new CampaignClient({
    algorand: algorand ?? getSdkConfig().algorand,
    appId,
    defaultSender: session.address,
    defaultSigner: session.signer,
  })
}

/**
 * A vault client bound to the session's sender and signer.
 *
 * @param session Wallet session holding the signer and address.
 * @param algorand Optional client for this build; defaults to the session's active client.
 * @returns The configured vault client.
 */
export function vaultClientFor(session: WalletSession, algorand?: AlgorandClient): ClaimsVaultClient {
  const config = getSdkConfig()
  return new ClaimsVaultClient({
    algorand: algorand ?? config.algorand,
    appId: config.vaultAppId,
    defaultSender: session.address,
    defaultSigner: session.signer,
  })
}

/**
 * A Registry client bound to the session's sender and signer.
 *
 * @param session Wallet session holding the signer and address.
 * @param appId Registry app id; defaults to the SDK session's configured Registry.
 * @returns The configured Registry client.
 */
export function registryClientFor(session: WalletSession, appId?: bigint): RegistryClient {
  const { algorand, registryAppId } = getSdkConfig()
  return new RegistryClient({
    algorand,
    appId: appId ?? registryAppId,
    defaultSender: session.address,
    defaultSigner: session.signer,
  })
}

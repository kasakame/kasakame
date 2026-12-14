import { getAlgoNetworkFromViteEnvironment } from '../utils/network/getAlgoClientConfigs'

/**
 * Lora transaction URL for the configured network.
 *
 * @param txId Base32 transaction id.
 * @returns The explorer URL.
 */
export function explorerTxUrl(txId: string): string {
  return `https://lora.algokit.io/${encodeURIComponent(getAlgoNetworkFromViteEnvironment())}/tx/${encodeURIComponent(txId)}`
}

/**
 * Lora account URL for the configured network.
 *
 * @param address Algorand address.
 * @returns The explorer URL.
 */
export function explorerAccountUrl(address: string): string {
  return `https://lora.algokit.io/${encodeURIComponent(getAlgoNetworkFromViteEnvironment())}/account/${encodeURIComponent(address)}/`
}

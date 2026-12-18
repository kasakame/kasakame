import { logCli } from '../../log.js'
import type { WalletConnectOptions } from './types.js'

const BRIDGE_CONFIG_URL = 'https://wc.perawallet.app/config.json'
const FALLBACK_BRIDGE = 'https://wallet-connect-a.perawallet.app'
const BRIDGE_TIMEOUT_MS = 10_000

/**
 * Whether a value parses as an https URL.
 *
 * @param value URL string to check.
 * @returns True when the URL uses https.
 */
export function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * Pick a WalletConnect v1 bridge from the Pera config, with a known fallback.
 *
 * @param options Overrides for the bridge.
 * @returns The bridge URL.
 */
export async function resolveBridge(options: WalletConnectOptions): Promise<string> {
  if (options.bridge !== undefined) {
    if (!isHttpsUrl(options.bridge)) throw new Error(`WalletConnect bridge must be an https URL: ${options.bridge}`)
    return options.bridge
  }
  try {
    const response = await fetch(BRIDGE_CONFIG_URL, { signal: AbortSignal.timeout(BRIDGE_TIMEOUT_MS) })
    if (!response.ok) throw new Error(`Bridge config responded ${String(response.status)}`)
    const config: unknown = await response.json()
    const servers =
      config !== null && typeof config === 'object' && 'servers' in config && Array.isArray(config.servers)
        ? config.servers.filter((server): server is string => typeof server === 'string' && isHttpsUrl(server))
        : []
    const chosen = servers[Math.floor(Math.random() * servers.length)]
    if (chosen !== undefined) return chosen
    logCli('debug', 'wallet.bridge.fallback', { bridge: FALLBACK_BRIDGE, reason: 'empty bridge list' })
    return FALLBACK_BRIDGE
  } catch (error) {
    logCli('debug', 'wallet.bridge.fallback', { bridge: FALLBACK_BRIDGE, reason: 'config fetch failed', error })
    return FALLBACK_BRIDGE
  }
}

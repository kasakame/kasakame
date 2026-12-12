import { pera } from '@perawallet/use-wallet-pera'
import type { WalletAdapterConfig } from '@txnlab/use-wallet'
import { WalletManager } from '@txnlab/use-wallet'
import { defly } from '@txnlab/use-wallet-defly'
import { exodus } from '@txnlab/use-wallet-exodus'
import { kmd } from '@txnlab/use-wallet-kmd'
import {
  getAlgodConfigFromViteEnvironment,
  getAlgoNetworkFromViteEnvironment,
  getKmdConfigFromViteEnvironment,
} from '../utils/network/getAlgoClientConfigs'

let cachedManager: WalletManager | undefined

const MAINNET_CHAIN_ID = 416001
const TESTNET_CHAIN_ID = 416002

/** WalletConnect chain ids for the networks KasaKame supports; LocalNet uses KMD and needs no pin. */
export const WALLET_CHAIN_IDS = { mainnet: MAINNET_CHAIN_ID, testnet: TESTNET_CHAIN_ID } as const

type WalletChainId = (typeof WALLET_CHAIN_IDS)[keyof typeof WALLET_CHAIN_IDS]

function walletChainId(network: string): WalletChainId | undefined {
  if (network === 'mainnet') return WALLET_CHAIN_IDS.mainnet
  if (network === 'testnet') return WALLET_CHAIN_IDS.testnet
  return undefined
}

/**
 * The shared wallet manager, created once on first use; constructing it during render would reset wallet state, and reading config here keeps missing-env failures in the render tree.
 *
 * @returns The shared WalletManager instance.
 */
export function getWalletManager(): WalletManager {
  if (cachedManager === undefined) {
    let supportedWallets: WalletAdapterConfig[]
    if (getAlgoNetworkFromViteEnvironment() === 'localnet') {
      const kmdConfig = getKmdConfigFromViteEnvironment()
      supportedWallets = [
        kmd({
          baseServer: kmdConfig.server,
          token: typeof kmdConfig.token === 'string' ? kmdConfig.token : JSON.stringify(kmdConfig.token),
          port: String(kmdConfig.port),
          wallet: kmdConfig.wallet,
          // Invoked by the KMD adapter on real connects only; unit tests never reach a KMD daemon.
          /* v8 ignore next */
          promptForPassword: () => Promise.resolve(kmdConfig.password),
        }),
      ]
    } else {
      // Pin WalletConnect sessions to the configured chain so a wallet on another network fails at connect, before any signing prompt.
      const chainId = walletChainId(getAlgoNetworkFromViteEnvironment())
      const chainPin = chainId === undefined ? {} : { chainId }
      supportedWallets = [
        defly(chainPin),
        pera(chainPin),
        exodus(),
        // If you are interested in the WalletConnect v2 provider, see https://github.com/TxnLab/use-wallet for integration instructions
      ]
    }
    const algodConfig = getAlgodConfigFromViteEnvironment()
    cachedManager = new WalletManager({
      wallets: supportedWallets,
      defaultNetwork: algodConfig.network,
      networks: {
        [algodConfig.network]: {
          algod: {
            baseServer: algodConfig.server,
            port: algodConfig.port,
            token: typeof algodConfig.token === 'string' ? algodConfig.token : JSON.stringify(algodConfig.token),
          },
        },
      },
    })
  }
  return cachedManager
}

/**
 * Best-effort disconnect to clear a dead wallet session so reconnecting is one click; it never throws, so callers fire-and-forget with void disconnectQuietly(...).
 *
 * @param activeWallet The active wallet from useWallet, if any.
 */
export async function disconnectQuietly(activeWallet: { disconnect: () => Promise<void> } | null | undefined): Promise<void> {
  await activeWallet?.disconnect().catch(() => undefined)
}

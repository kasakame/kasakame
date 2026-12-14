import { pera } from '@perawallet/use-wallet-pera'
import type { WalletAdapterConfig } from '@txnlab/use-wallet'
import { WalletManager } from '@txnlab/use-wallet'
import { defly } from '@txnlab/use-wallet-defly'
import { exodus } from '@txnlab/use-wallet-exodus'
import {
  getAlgodConfigFromViteEnvironment,
  getAlgoNetworkFromViteEnvironment,
  getKmdConfigFromViteEnvironment,
} from '../utils/network/getAlgoClientConfigs'

let managerPromise: Promise<WalletManager> | undefined

const MAINNET_CHAIN_ID = 416001
const TESTNET_CHAIN_ID = 416002

/** WalletConnect chain ids for the networks KasaKame supports; LocalNet uses KMD and needs no pin. */
const WALLET_CHAIN_IDS = { mainnet: MAINNET_CHAIN_ID, testnet: TESTNET_CHAIN_ID } as const

type WalletChainId = (typeof WALLET_CHAIN_IDS)[keyof typeof WALLET_CHAIN_IDS]

function walletChainId(network: string): WalletChainId | undefined {
  if (network === 'mainnet') return WALLET_CHAIN_IDS.mainnet
  if (network === 'testnet') return WALLET_CHAIN_IDS.testnet
  return undefined
}

/**
 * Create the shared wallet manager once on first use; constructing it during render would reset wallet state, and reading config here keeps missing-env failures in the render tree.
 *
 * @returns The shared WalletManager instance.
 */
export function loadWalletManager(): Promise<WalletManager> {
  managerPromise ??= createWalletManager().catch((error: unknown) => {
    // Let the ErrorBoundary's retry start a fresh load after a config failure.
    managerPromise = undefined
    throw error
  })
  return managerPromise
}

/**
 * Build the wallet manager for the configured network, importing KMD only for LocalNet.
 *
 * @returns The new WalletManager instance.
 */
async function createWalletManager(): Promise<WalletManager> {
  let supportedWallets: WalletAdapterConfig[]
  if (getAlgoNetworkFromViteEnvironment() === 'localnet') {
    // Import KMD only for LocalNet so the other network bundles do not carry it.
    const { kmd } = await import('@txnlab/use-wallet-kmd')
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
    // shortcut: pin the session at connect; use-wallet exposes no wallet chain, so a mid-session switch surfaces via the rejection.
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
  return new WalletManager({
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

/**
 * Best-effort disconnect to clear a dead wallet session so reconnecting is one click; it never throws, so callers fire-and-forget with void disconnectQuietly(...).
 *
 * @param activeWallet The active wallet from useWallet, if any.
 */
export async function disconnectQuietly(activeWallet: { disconnect: () => Promise<void> } | null | undefined): Promise<void> {
  await activeWallet?.disconnect().catch(() => undefined)
}

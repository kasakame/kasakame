import type { SignerSession } from '../types.js'

export interface WalletConnectOptions {
  bridge?: string
  storagePath?: string
}

export interface WalletSessionInfo {
  address: string
  walletName: string
}

export interface LoginResult {
  session: WalletSessionInfo
  reused: boolean
}

export interface WalletConnection extends SignerSession {
  info: WalletSessionInfo
}

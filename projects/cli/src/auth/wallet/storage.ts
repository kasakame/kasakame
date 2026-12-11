import type { ISessionStorage, IWalletConnectSession } from '@perawallet/walletconnect'
import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const DIRECTORY_MODE = 0o700
const FILE_MODE = 0o600

const SESSION_PRIMITIVES: readonly (readonly [keyof IWalletConnectSession, 'boolean' | 'number' | 'string'])[] = [
  ['connected', 'boolean'],
  ['chainId', 'number'],
  ['bridge', 'string'],
  ['key', 'string'],
  ['clientId', 'string'],
  ['peerId', 'string'],
  ['handshakeId', 'number'],
  ['handshakeTopic', 'string'],
]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function isMetaOrNull(value: unknown): boolean {
  return value === null || typeof value === 'object'
}

function isWalletSession(value: unknown): value is IWalletConnectSession {
  if (!isRecord(value)) return false
  const primitives = SESSION_PRIMITIVES.every(([field, type]) => typeof value[field] === type)
  return primitives && isStringArray(value.accounts) && isMetaOrNull(value.clientMeta) && isMetaOrNull(value.peerMeta)
}

/** Store one WalletConnect session in a JSON file. */
export class FileSessionStorage implements ISessionStorage {
  /**
   * Create the storage and its private directory.
   *
   * @param file Session file path.
   */
  constructor(private readonly file: string) {
    const directory = dirname(file)
    mkdirSync(directory, { recursive: true, mode: DIRECTORY_MODE })
    chmodSync(directory, DIRECTORY_MODE)
    if (existsSync(file)) chmodSync(file, FILE_MODE)
  }

  getSession(): IWalletConnectSession | null {
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.file, 'utf8'))
      return isWalletSession(parsed) ? parsed : null
    } catch {
      return null
    }
  }

  setSession(session: IWalletConnectSession): IWalletConnectSession {
    const temporary = `${this.file}.${randomUUID()}.tmp`
    try {
      writeFileSync(temporary, `${JSON.stringify(session)}\n`, { mode: FILE_MODE })
      renameSync(temporary, this.file)
      chmodSync(this.file, FILE_MODE)
    } finally {
      rmSync(temporary, { force: true })
    }
    return session
  }

  removeSession(): void {
    rmSync(this.file, { force: true })
  }
}

/**
 * Where the WalletConnect v1 session for TestNet is stored.
 *
 * @returns Absolute session file path.
 */
export function defaultSessionStoragePath(): string {
  return join(homedir(), '.kasakame', 'walletconnect', 'testnet.json')
}

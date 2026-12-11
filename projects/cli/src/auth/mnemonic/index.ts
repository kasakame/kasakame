import type { WalletSession } from '@kasakame/sdk'
import type { Account } from 'algosdk'
import { makeBasicAccountTransactionSigner, mnemonicToSecretKey } from 'algosdk'
import { readFileSync, statSync } from 'node:fs'
import { peraAddress, peraSession } from './pera.js'

function normalizeMnemonic(words: string): string {
  // eslint-disable-next-line unicorn/prefer-string-replace-all -- the CLI TS lib predates replaceAll.
  return words.trim().toLowerCase().replace(/\s+/gu, ' ')
}

const PERMISSIVE_MODE_MASK = 0o077

/**
 * Read the mnemonic from a file or the environment.
 *
 * @param file Optional mnemonic file path.
 * @param env Environment variables to read.
 * @returns The normalized mnemonic.
 */
export function resolveMnemonic(file: string | undefined, env: NodeJS.ProcessEnv = process.env): string {
  let words: string | undefined
  if (file === undefined) {
    words = env.KASAKAME_MNEMONIC
  } else {
    let mode: number
    try {
      const { mode: fileMode } = statSync(file)
      mode = fileMode
    } catch (cause) {
      throw new Error(`Cannot read mnemonic file: ${file}`, { cause })
    }
    /* v8 ignore next 3 - Windows has no POSIX group/other permission bits. */
    if (process.platform !== 'win32' && (mode & PERMISSIVE_MODE_MASK) !== 0) {
      throw new Error(`Mnemonic file ${file} is accessible by group or others; run chmod 600 ${file}`)
    }
    try {
      words = readFileSync(file, 'utf8')
    } catch (cause) {
      throw new Error(`Cannot read mnemonic file: ${file}`, { cause })
    }
    if (words.trim() === '') throw new Error(`Mnemonic file is empty: ${file}`)
  }
  if (words === undefined || words.trim() === '') {
    throw new Error('Missing mnemonic: pass --mnemonic-file or set KASAKAME_MNEMONIC')
  }
  return normalizeMnemonic(words)
}

function peraTarget(address: string | undefined): string {
  if (address === undefined) {
    throw new Error(
      'A 24-word Pera Universal Wallet phrase can derive several accounts; pass --address so the CLI knows which one to sign with',
    )
  }
  return address
}

function algo25Account(words: string, address: string | undefined): Account {
  let account: Account
  try {
    account = mnemonicToSecretKey(words)
  } catch (cause) {
    throw new Error('Invalid mnemonic: expected a 25-word Algo25 phrase or a 24-word Pera Universal Wallet phrase', { cause })
  }

  const derived = account.addr.toString()
  if (address !== undefined && address !== derived) {
    throw new Error(`The mnemonic does not control ${address}`)
  }
  return account
}

/**
 * Resolve a 25-word Algo25 or 24-word Pera Universal Wallet mnemonic to its address without building a transaction signer.
 *
 * @param file Optional mnemonic file path.
 * @param env Environment variables to read.
 * @param address Address the phrase must control; required for 24-word phrases.
 * @returns The address the phrase controls.
 */
export async function mnemonicAddress(file: string | undefined, env: NodeJS.ProcessEnv = process.env, address?: string): Promise<string> {
  const words = resolveMnemonic(file, env)
  if (words.split(/\s+/u).length === PERA_WORD_COUNT) {
    return peraAddress(words, peraTarget(address))
  }
  const account = algo25Account(words, address)
  const derived = account.addr.toString()
  account.sk.fill(0)
  return derived
}

const PERA_WORD_COUNT = 24

/** A mnemonic signer session and the cleanup that zeroes its secret key material. */
export interface MnemonicSession {
  wallet: WalletSession
  close: () => void
}

/**
 * Decode a 25-word Algo25 or 24-word Pera Universal Wallet mnemonic into an SDK wallet session; a 24-word phrase uses `address` to pick the signing account.
 *
 * @param file Optional mnemonic file path.
 * @param env Environment variables to read.
 * @param address Address the phrase must control; required for 24-word phrases.
 * @returns The address, local signer, and cleanup.
 */
export async function mnemonicSession(
  file: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
  address?: string,
): Promise<MnemonicSession> {
  const words = resolveMnemonic(file, env)
  if (words.split(/\s+/u).length === PERA_WORD_COUNT) {
    return peraSession(words, peraTarget(address))
  }

  const account = algo25Account(words, address)
  return {
    wallet: { address: account.addr.toString(), signer: makeBasicAccountTransactionSigner(account) },
    close: () => {
      account.sk.fill(0)
    },
  }
}

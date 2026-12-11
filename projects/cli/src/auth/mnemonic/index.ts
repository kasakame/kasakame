import type { Account } from 'algosdk'
import { makeBasicAccountTransactionSigner, mnemonicToSecretKey } from 'algosdk'
import { closeSync, fstatSync, openSync, readFileSync } from 'node:fs'
import type { SignerSession } from '../types.js'
import { peraAddress, peraSession } from './pera.js'

function normalizeMnemonic(words: string): string {
  return words.trim().toLowerCase().split(/\s+/u).join(' ')
}

function zeroSecretKey(account: Account): void {
  account.sk.fill(0)
}

const PERMISSIVE_MODE_MASK = 0o077

function readMnemonicFile(file: string): string {
  let descriptor: number
  try {
    descriptor = openSync(file, 'r')
  } catch (cause) {
    throw new Error(`Cannot read mnemonic file: ${file}`, { cause })
  }
  try {
    const stats = fstatSync(descriptor)
    if (!stats.isFile()) throw new Error(`Cannot read mnemonic file: ${file}`)
    /* v8 ignore next 3 - Windows has no POSIX group/other permission bits. */
    if (process.platform !== 'win32' && (stats.mode & PERMISSIVE_MODE_MASK) !== 0) {
      throw new Error(`Mnemonic file ${file} is accessible by group or others; run chmod 600 ${file}`)
    }
    const words = readFileSync(descriptor, 'utf8')
    if (words.trim() === '') throw new Error(`Mnemonic file is empty: ${file}`)
    return words
  } finally {
    closeSync(descriptor)
  }
}

/**
 * Whether a mnemonic source (file or environment) is configured.
 *
 * @param file Optional mnemonic file path.
 * @param env Environment variables to read.
 * @returns True when a source is configured.
 */
export function hasMnemonicSource(file: string | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  return file !== undefined || Boolean(env.KASAKAME_MNEMONIC?.trim())
}

/**
 * Read the mnemonic from a file or the environment.
 *
 * @param file Optional mnemonic file path.
 * @param env Environment variables to read.
 * @returns The normalized mnemonic.
 */
export function resolveMnemonic(file: string | undefined, env: NodeJS.ProcessEnv = process.env): string {
  const words = file === undefined ? env.KASAKAME_MNEMONIC : readMnemonicFile(file)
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
    zeroSecretKey(account)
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
  zeroSecretKey(account)
  return derived
}

const PERA_WORD_COUNT = 24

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
): Promise<SignerSession> {
  const words = resolveMnemonic(file, env)
  if (words.split(/\s+/u).length === PERA_WORD_COUNT) {
    return peraSession(words, peraTarget(address))
  }

  const account = algo25Account(words, address)
  try {
    const signer = makeBasicAccountTransactionSigner(account)
    return {
      wallet: { address: account.addr.toString(), signer },
      close: () => {
        zeroSecretKey(account)
      },
    }
  } catch (error) {
    zeroSecretKey(account)
    throw error
  }
}

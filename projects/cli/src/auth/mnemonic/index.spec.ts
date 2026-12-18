import type * as xhd from '@algorandfoundation/xhd-wallet-api'
import { XHDWalletAPI } from '@algorandfoundation/xhd-wallet-api'
import { PERA_ARC52_VECTOR } from '@kasakame/utils/testing'
import type * as algosdk from 'algosdk'
import {
  decodeAddress,
  decodeSignedTransaction,
  generateAccount,
  makePaymentTxnWithSuggestedParamsFromObject,
  secretKeyToMnemonic,
} from 'algosdk'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mnemonicAddress, mnemonicSession, resolveMnemonic } from './index.js'

const mnemonicToSecretKeyMock = vi.hoisted(() => vi.fn<(words: string) => algosdk.Account>())
const fromSeedMock = vi.hoisted(() => vi.fn<(seed: Buffer) => Uint8Array>())
const makeBasicSignerMock = vi.hoisted(() => vi.fn<typeof algosdk.makeBasicAccountTransactionSigner>())
const addressWithSignersMock = vi.hoisted(() => vi.fn<typeof algosdk.addressWithSignersFromRawEd25519Signer>())

vi.mock('algosdk', async (importOriginal) => {
  const actual = await importOriginal<typeof algosdk>()
  mnemonicToSecretKeyMock.mockImplementation(actual.mnemonicToSecretKey)
  makeBasicSignerMock.mockImplementation(actual.makeBasicAccountTransactionSigner)
  addressWithSignersMock.mockImplementation(actual.addressWithSignersFromRawEd25519Signer)
  return {
    ...actual,
    mnemonicToSecretKey: mnemonicToSecretKeyMock,
    makeBasicAccountTransactionSigner: makeBasicSignerMock,
    addressWithSignersFromRawEd25519Signer: addressWithSignersMock,
  }
})

vi.mock('@algorandfoundation/xhd-wallet-api', async (importOriginal) => {
  const actual = await importOriginal<typeof xhd>()
  fromSeedMock.mockImplementation(actual.fromSeed)
  return { ...actual, fromSeed: fromSeedMock }
})

const ACCOUNT = generateAccount()
const WORDS = secretKeyToMnemonic(ACCOUNT.sk)
const OTHER_ACCOUNT = generateAccount()
const OTHER_WORDS = secretKeyToMnemonic(OTHER_ACCOUNT.sk)

const UNIVERSAL_WORDS = PERA_ARC52_VECTOR.mnemonic
const UNIVERSAL_ADDRESS = PERA_ARC52_VECTOR.address

let directory: string

beforeEach(() => {
  mnemonicToSecretKeyMock.mockClear()
  fromSeedMock.mockClear()
  makeBasicSignerMock.mockClear()
  addressWithSignersMock.mockClear()
  directory = mkdtempSync(join(tmpdir(), 'kasakame-mnemonic-'))
})

afterEach(() => {
  rmSync(directory, { recursive: true, force: true })
})

function writeMnemonic(name: string, words: string): string {
  const file = join(directory, name)
  writeFileSync(file, `${words}\n`, { mode: 0o600 })
  return file
}

function lastSecretKey(): Uint8Array {
  const result = mnemonicToSecretKeyMock.mock.results[mnemonicToSecretKeyMock.mock.results.length - 1]
  assert(result?.type === 'return')
  return result.value.sk
}

function lastRootKey(): Uint8Array {
  const result = fromSeedMock.mock.results[fromSeedMock.mock.results.length - 1]
  assert(result?.type === 'return')
  return result.value
}

function isZeroed(bytes: Uint8Array): boolean {
  return bytes.every((byte) => byte === 0)
}

describe('resolveMnemonic', () => {
  it('reads KASAKAME_MNEMONIC', () => {
    expect(resolveMnemonic(undefined, { KASAKAME_MNEMONIC: WORDS })).toBe(WORDS)
  })

  it('lowercases the phrase', () => {
    expect(resolveMnemonic(undefined, { KASAKAME_MNEMONIC: WORDS.toUpperCase() })).toBe(WORDS)
  })

  it('reads a mnemonic file', () => {
    expect(resolveMnemonic(writeMnemonic('test.mnemonic', WORDS), {})).toBe(WORDS)
  })

  it('prefers the file over the environment', () => {
    expect(resolveMnemonic(writeMnemonic('test.mnemonic', WORDS), { KASAKAME_MNEMONIC: OTHER_WORDS })).toBe(WORDS)
  })

  it('rejects an empty file instead of falling back to the environment', () => {
    expect(() => resolveMnemonic(writeMnemonic('empty.mnemonic', ''), { KASAKAME_MNEMONIC: WORDS })).toThrow('Mnemonic file is empty')
  })

  it('collapses internal whitespace', () => {
    expect(resolveMnemonic(writeMnemonic('lines.mnemonic', WORDS.split(' ').join('\n')), {})).toBe(WORDS)
  })

  it.skipIf(process.platform === 'win32')('rejects a file readable by group or others', () => {
    const file = writeMnemonic('open.mnemonic', WORDS)
    chmodSync(file, 0o644)

    expect(() => resolveMnemonic(file, {})).toThrow('accessible by group or others')
  })

  it('rejects a directory path as a mnemonic file', () => {
    expect(() => resolveMnemonic(directory, {})).toThrow('Cannot read mnemonic file')
  })

  it('rejects a missing mnemonic', () => {
    expect(() => resolveMnemonic(undefined, {})).toThrow('Missing mnemonic')
    expect(() => resolveMnemonic(undefined, { KASAKAME_MNEMONIC: '   ' })).toThrow('Missing mnemonic')
  })

  it('rejects an unreadable file with the underlying cause', () => {
    let caught: unknown
    try {
      resolveMnemonic(join(directory, 'missing.mnemonic'), { KASAKAME_MNEMONIC: WORDS })
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(Error)
    assert(caught instanceof Error)
    expect(caught.message).toContain('Cannot read mnemonic file')
    expect(caught.cause).toBeInstanceOf(Error)
  })
})

describe('mnemonicAddress', () => {
  it('returns the Algo25 address without building a signer', async () => {
    expect(await mnemonicAddress(undefined, { KASAKAME_MNEMONIC: WORDS })).toBe(ACCOUNT.addr.toString())
    expect(isZeroed(lastSecretKey())).toBe(true)
  })

  it('reads a mnemonic file', async () => {
    expect(await mnemonicAddress(writeMnemonic('test.mnemonic', WORDS), {})).toBe(ACCOUNT.addr.toString())
  })

  it('accepts the matching Algo25 address', async () => {
    expect(await mnemonicAddress(undefined, { KASAKAME_MNEMONIC: WORDS }, ACCOUNT.addr.toString())).toBe(ACCOUNT.addr.toString())
  })

  it('rejects a mismatched Algo25 address and zeroes the key', async () => {
    await expect(mnemonicAddress(undefined, { KASAKAME_MNEMONIC: WORDS }, OTHER_ACCOUNT.addr.toString())).rejects.toThrow(
      `The mnemonic does not control ${OTHER_ACCOUNT.addr.toString()}`,
    )
    expect(isZeroed(lastSecretKey())).toBe(true)
  })

  it('propagates a missing mnemonic', async () => {
    await expect(mnemonicAddress(undefined, {})).rejects.toThrow('Missing mnemonic')
  })

  it('rejects an unknown phrase length with the underlying cause', async () => {
    const invalid = writeMnemonic('invalid.mnemonic', WORDS.split(' ').slice(0, 12).join(' '))
    const caught: unknown = await mnemonicAddress(invalid, {}).catch((error: unknown) => error)
    expect(caught).toBeInstanceOf(Error)
    assert(caught instanceof Error)
    expect(caught.message).toContain('Invalid mnemonic')
    expect(caught.cause).toBeInstanceOf(Error)
  })

  it('requires an address for a 24-word phrase', async () => {
    await expect(mnemonicAddress(undefined, { KASAKAME_MNEMONIC: UNIVERSAL_WORDS })).rejects.toThrow(
      'A 24-word Pera Universal Wallet phrase can derive several accounts; pass --address',
    )
  })

  it('rejects a malformed address for a 24-word phrase', async () => {
    await expect(mnemonicAddress(undefined, { KASAKAME_MNEMONIC: UNIVERSAL_WORDS }, 'ADDRESS')).rejects.toThrow('Invalid address: ADDRESS')
  })

  it('returns the matched Pera address', async () => {
    expect(await mnemonicAddress(undefined, { KASAKAME_MNEMONIC: UNIVERSAL_WORDS }, UNIVERSAL_ADDRESS)).toBe(UNIVERSAL_ADDRESS)
    expect(isZeroed(lastRootKey())).toBe(true)
  })

  it('normalizes a multi-line 24-word file', async () => {
    const file = writeMnemonic('pera-lines.mnemonic', UNIVERSAL_WORDS.split(' ').join('\n'))
    expect(await mnemonicAddress(file, {}, UNIVERSAL_ADDRESS)).toBe(UNIVERSAL_ADDRESS)
  })

  it('normalizes an uppercase 24-word phrase', async () => {
    expect(await mnemonicAddress(undefined, { KASAKAME_MNEMONIC: UNIVERSAL_WORDS.toUpperCase() }, UNIVERSAL_ADDRESS)).toBe(
      UNIVERSAL_ADDRESS,
    )
  })

  it('rejects an invalid 24-word phrase', async () => {
    const invalid = Array.from({ length: 24 }, () => 'zoo').join(' ')
    await expect(mnemonicAddress(undefined, { KASAKAME_MNEMONIC: invalid }, UNIVERSAL_ADDRESS)).rejects.toThrow('Invalid 24-word')
  })

  it('rejects a 24-word address the phrase does not control and zeroes the root key', async () => {
    await expect(mnemonicAddress(undefined, { KASAKAME_MNEMONIC: UNIVERSAL_WORDS }, OTHER_ACCOUNT.addr.toString())).rejects.toThrow(
      `No account in the 24-word mnemonic matches ${OTHER_ACCOUNT.addr.toString()}`,
    )
    expect(isZeroed(lastRootKey())).toBe(true)
  })
})

describe('mnemonicSession', () => {
  it('decodes the environment mnemonic', async () => {
    const { wallet, close } = await mnemonicSession(undefined, { KASAKAME_MNEMONIC: WORDS })

    expect(wallet.address).toBe(ACCOUNT.addr.toString())
    expect(typeof wallet.signer).toBe('function')
    await close()
  })

  it('zeroes the Algo25 key when the session closes', async () => {
    const { close } = await mnemonicSession(undefined, { KASAKAME_MNEMONIC: WORDS })
    const secretKey = lastSecretKey()
    expect(isZeroed(secretKey)).toBe(false)

    await close()

    expect(isZeroed(secretKey)).toBe(true)
  })

  it('zeroes the Algo25 key when the signer cannot be created', async () => {
    makeBasicSignerMock.mockImplementationOnce(() => {
      throw new Error('signer failed')
    })

    await expect(mnemonicSession(undefined, { KASAKAME_MNEMONIC: WORDS })).rejects.toThrow('signer failed')
    expect(isZeroed(lastSecretKey())).toBe(true)
  })

  it('decodes a mnemonic file', async () => {
    expect((await mnemonicSession(writeMnemonic('test.mnemonic', WORDS), {})).wallet.address).toBe(ACCOUNT.addr.toString())
  })

  it('accepts an address the Algo25 phrase controls', async () => {
    expect((await mnemonicSession(undefined, { KASAKAME_MNEMONIC: WORDS }, ACCOUNT.addr.toString())).wallet.address).toBe(
      ACCOUNT.addr.toString(),
    )
  })

  it('rejects an address the Algo25 phrase does not control and zeroes the key', async () => {
    await expect(mnemonicSession(undefined, { KASAKAME_MNEMONIC: WORDS }, OTHER_ACCOUNT.addr.toString())).rejects.toThrow(
      `The mnemonic does not control ${OTHER_ACCOUNT.addr.toString()}`,
    )
    expect(isZeroed(lastSecretKey())).toBe(true)
  })

  it('propagates a missing mnemonic', async () => {
    await expect(mnemonicSession(undefined, {})).rejects.toThrow('Missing mnemonic')
  })

  it('rejects an unknown phrase length', async () => {
    const invalid = writeMnemonic('invalid.mnemonic', WORDS.split(' ').slice(0, 12).join(' '))
    await expect(mnemonicSession(invalid, {})).rejects.toThrow('Invalid mnemonic')
  })

  it('requires an address for a 24-word phrase', async () => {
    await expect(mnemonicSession(undefined, { KASAKAME_MNEMONIC: UNIVERSAL_WORDS })).rejects.toThrow(
      'A 24-word Pera Universal Wallet phrase can derive several accounts; pass --address',
    )
  })

  it('rejects a malformed address for a 24-word phrase', async () => {
    await expect(mnemonicSession(undefined, { KASAKAME_MNEMONIC: UNIVERSAL_WORDS }, 'ADDRESS')).rejects.toThrow('Invalid address: ADDRESS')
  })

  it('zeroes the BIP-39 seed after deriving the root key', async () => {
    const original = fromSeedMock.getMockImplementation()
    assert(original !== undefined)
    let seed: Buffer | undefined
    fromSeedMock.mockImplementationOnce((input: Buffer) => {
      seed = input
      return original(input)
    })

    const { wallet, close } = await mnemonicSession(undefined, { KASAKAME_MNEMONIC: UNIVERSAL_WORDS }, UNIVERSAL_ADDRESS)
    expect(wallet.address).toBe(UNIVERSAL_ADDRESS)
    assert(seed !== undefined)
    expect(isZeroed(seed)).toBe(true)
    await close()
  })

  it('zeroes the BIP-39 seed when deriving the root key fails', async () => {
    let seed: Buffer | undefined
    fromSeedMock.mockImplementationOnce((input: Buffer) => {
      seed = input
      throw new Error('root key failed')
    })

    await expect(mnemonicSession(undefined, { KASAKAME_MNEMONIC: UNIVERSAL_WORDS }, UNIVERSAL_ADDRESS)).rejects.toThrow('root key failed')
    assert(seed !== undefined)
    expect(isZeroed(seed)).toBe(true)
  })

  it('derives and signs for the ARC-52 reference vector', async () => {
    const { wallet, close } = await mnemonicSession(undefined, { KASAKAME_MNEMONIC: UNIVERSAL_WORDS }, UNIVERSAL_ADDRESS)
    const rootKey = lastRootKey()
    expect(wallet.address).toBe(UNIVERSAL_ADDRESS)

    const txn = makePaymentTxnWithSuggestedParamsFromObject({
      sender: UNIVERSAL_ADDRESS,
      receiver: UNIVERSAL_ADDRESS,
      amount: 0,
      suggestedParams: {
        fee: 0,
        minFee: 1000,
        flatFee: true,
        firstValid: 1,
        lastValid: 1000,
        genesisHash: new Uint8Array(32),
        genesisID: 'testnet-v1.0',
      },
    })
    const [signed] = await wallet.signer([txn], [0])
    expect(signed).toBeDefined()
    assert(signed !== undefined)
    const decoded = decodeSignedTransaction(signed)
    expect(decoded.sig).toBeDefined()
    assert(decoded.sig !== undefined)
    expect(
      await new XHDWalletAPI().verifyWithPublicKey(decoded.sig, decoded.txn.bytesToSign(), decodeAddress(UNIVERSAL_ADDRESS).publicKey),
    ).toBe(true)
    await close()
    expect(isZeroed(rootKey)).toBe(true)
  })

  it('zeroes the Pera root key when the signer cannot be created', async () => {
    addressWithSignersMock.mockImplementationOnce(() => {
      throw new Error('signer failed')
    })

    await expect(mnemonicSession(undefined, { KASAKAME_MNEMONIC: UNIVERSAL_WORDS }, UNIVERSAL_ADDRESS)).rejects.toThrow('signer failed')
    expect(isZeroed(lastRootKey())).toBe(true)
  })

  it('rejects an address the 24-word phrase does not control and zeroes the root key', async () => {
    await expect(mnemonicSession(undefined, { KASAKAME_MNEMONIC: UNIVERSAL_WORDS }, OTHER_ACCOUNT.addr.toString())).rejects.toThrow(
      `No account in the 24-word mnemonic matches ${OTHER_ACCOUNT.addr.toString()}`,
    )
    expect(isZeroed(lastRootKey())).toBe(true)
  })
})

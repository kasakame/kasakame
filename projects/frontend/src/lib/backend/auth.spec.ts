import { ScopeType } from '@txnlab/use-wallet'
import algosdk from 'algosdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockFetch } from '../../test/fetch'
import { required } from '../../test/required'
import { TRANSACTION_FALLBACK_NOTICE } from '../errors'
import type * as Log from '../log'
import { logDebug, logError } from '../log'
import type { SignIn, SignTxn } from './auth'
import { adaptSignData, adaptSignTransaction, clearSession, ensureSession, signInWithTransaction } from './auth'

const logDebugMock = vi.mocked(logDebug)
const logErrorMock = vi.mocked(logError)

vi.mock('../log', async (importOriginal) => {
  const actual = await importOriginal<typeof Log>()
  return {
    ...actual,
    logDebug: vi.fn<typeof logDebug>(),
    logError: vi.fn<typeof logError>(),
  }
})

beforeEach(() => {
  logDebugMock.mockClear()
  logErrorMock.mockClear()
})

const { algodParamsMock } = vi.hoisted(() => ({ algodParamsMock: vi.fn<() => Promise<algosdk.SuggestedParams>>() }))

vi.mock('../algorand', () => ({
  algorand: { client: { algod: { getTransactionParams: () => ({ do: () => algodParamsMock() }) } } },
}))

function okJson(json: unknown): { status: number; json: () => Promise<unknown> } {
  return { status: 200, json: () => Promise.resolve(json) }
}

describe('adaptSignData', () => {
  it('calls signData with the ARC-60 shape and maps the response', async () => {
    const signData = vi.fn<Parameters<typeof adaptSignData>[0]>().mockResolvedValue({
      data: '',
      signer: new Uint8Array(),
      domain: '',
      signature: new Uint8Array([1]),
      authenticatorData: new Uint8Array([2]),
    })

    await expect(adaptSignData(signData)('cGF5bG9hZA==')).resolves.toStrictEqual({
      signature: new Uint8Array([1]),
      authenticatorData: new Uint8Array([2]),
    })
    expect(signData).toHaveBeenCalledWith('cGF5bG9hZA==', { encoding: 'base64', scope: ScopeType.AUTH })
  })
})

describe('ensureSession', () => {
  afterEach(() => {
    clearSession()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  function sessionInput(overrides: Partial<SignIn> = {}): SignIn {
    return {
      baseUrl: 'http://backend',
      address: 'ADDRESS',
      chainId: 'algorand:testnet',
      sign: () => Promise.resolve({ signature: new Uint8Array([1, 2, 3]), authenticatorData: new Uint8Array([4, 5, 6]) }),
      statement: 'Sign in.',
      action: 'upload',
      ...overrides,
    }
  }

  function signInFlow(token: string) {
    return mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'n' }))
      .mockResolvedValueOnce(okJson({ token }))
  }

  it('logs a sign-in request failure with the operation and original error', async () => {
    const failure = new Error('offline')
    vi.stubGlobal('fetch', mockFetch().mockRejectedValue(failure))

    const rejection = await ensureSession(sessionInput()).catch((error: unknown) => error)
    expect(rejection).toHaveProperty('message', 'Could not start the upload. Is the backend reachable?')
    expect(rejection).toHaveProperty('cause', failure)
    expect(logErrorMock).toHaveBeenCalledWith('auth-challenge', failure, { path: '/auth/challenge', status: 0 })
    expect(logDebugMock).toHaveBeenCalledWith('auth-sign-in', expect.any(Error))
    expect(logDebugMock.mock.calls[0]?.[1]).toHaveProperty('cause', failure)
  })

  it('logs a failed signature verification with the auth-verify operation', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'n' }))
        .mockResolvedValueOnce({ status: 400, json: () => Promise.resolve(null) }),
    )

    await expect(ensureSession(sessionInput())).rejects.toThrow('Sign-in failed')
    expect(logErrorMock).toHaveBeenCalledWith('auth-verify', expect.any(Error), { path: '/auth/verify', status: 400 })
  })

  it('reuses the token for the same address without signing again', async () => {
    const sign = vi.fn<SignIn['sign']>().mockResolvedValue({ signature: new Uint8Array([1]), authenticatorData: new Uint8Array([2]) })
    vi.stubGlobal('fetch', signInFlow('session'))

    await expect(ensureSession(sessionInput({ sign }))).resolves.toBe('session')
    await expect(ensureSession(sessionInput({ sign }))).resolves.toBe('session')
    expect(sign).toHaveBeenCalledOnce()
  })

  it('signs in fresh for a different address', async () => {
    const sign = vi.fn<SignIn['sign']>().mockResolvedValue({ signature: new Uint8Array([1]), authenticatorData: new Uint8Array([2]) })
    vi.stubGlobal('fetch', signInFlow('session-a'))
    await expect(ensureSession(sessionInput({ sign, address: 'ADDRESS-A' }))).resolves.toBe('session-a')

    const secondFetch = signInFlow('session-b')
    vi.stubGlobal('fetch', secondFetch)
    await expect(ensureSession(sessionInput({ sign, address: 'ADDRESS-B' }))).resolves.toBe('session-b')

    expect(sign).toHaveBeenCalledTimes(2)
    const challengeInit = secondFetch.mock.calls[0]?.[1]
    expect(challengeInit?.body).toContain('"address":"ADDRESS-B"')
  })

  it('falls back to the transaction proof when message signing is unsupported', async () => {
    const sign = vi.fn<SignIn['sign']>().mockRejectedValue(new Error('Method not supported: signData'))
    const signTxn = vi.fn<SignTxn>().mockResolvedValue(new Uint8Array([7]))
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'n' }))
        .mockResolvedValueOnce(okJson({ nonce: 'n' }))
        .mockResolvedValueOnce(okJson({ token: 'session' })),
    )

    await expect(
      ensureSession(sessionInput({ address: txnAddress, sign, signTxn, getParams: () => Promise.resolve(fakeParams()) })),
    ).resolves.toBe('session')
    expect(signTxn).toHaveBeenCalledOnce()

    await expect(
      ensureSession(sessionInput({ address: txnAddress, sign, signTxn, getParams: () => Promise.resolve(fakeParams()) })),
    ).resolves.toBe('session')
    expect(sign).toHaveBeenCalledOnce()
    expect(signTxn).toHaveBeenCalledOnce()
  })

  it('falls back for unsupported signing-data wording', async () => {
    const sign = vi.fn<SignIn['sign']>().mockRejectedValue(new Error("This wallet doesn't support signing data"))
    const signTxn = vi.fn<SignTxn>().mockResolvedValue(new Uint8Array([7]))
    const onFallback = vi.fn<(message: string) => void>()
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'n' }))
        .mockResolvedValueOnce(okJson({ nonce: 'n' }))
        .mockResolvedValueOnce(okJson({ token: 'session' })),
    )

    await expect(
      ensureSession(sessionInput({ address: txnAddress, sign, signTxn, onFallback, getParams: () => Promise.resolve(fakeParams()) })),
    ).resolves.toBe('session')
    expect(onFallback).toHaveBeenCalledWith(TRANSACTION_FALLBACK_NOTICE)
  })

  it('does not fall back for unrelated errors', async () => {
    const sign = vi.fn<SignIn['sign']>().mockRejectedValue(new Error('Network unavailable'))
    const signTxn = vi.fn<SignTxn>()
    const onFallback = vi.fn<(message: string) => void>()
    vi.stubGlobal('fetch', mockFetch().mockResolvedValueOnce(okJson({ nonce: 'n' })))

    await expect(
      ensureSession(sessionInput({ address: txnAddress, sign, signTxn, onFallback, getParams: () => Promise.resolve(fakeParams()) })),
    ).rejects.toThrow('Network unavailable')
    expect(signTxn).not.toHaveBeenCalled()
    expect(onFallback).not.toHaveBeenCalled()
  })

  it('does not share an ARC-60 pre-warm with a transaction-capable call', async () => {
    const prewarmSign = vi.fn<SignIn['sign']>().mockRejectedValue(new Error('Method not supported: signData'))
    const fullSign = vi.fn<SignIn['sign']>().mockRejectedValue(new Error('Method not supported: signData'))
    const signTxn = vi.fn<SignTxn>().mockResolvedValue(new Uint8Array([7]))
    const onFallback = vi.fn<(message: string) => void>()
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'prewarm' }))
        .mockResolvedValueOnce(okJson({ nonce: 'full' }))
        .mockResolvedValueOnce(okJson({ nonce: 'fallback' }))
        .mockResolvedValueOnce(okJson({ token: 'session' })),
    )

    const prewarm = ensureSession(sessionInput({ address: txnAddress, sign: prewarmSign }))
    const full = ensureSession(
      sessionInput({ address: txnAddress, sign: fullSign, signTxn, onFallback, getParams: () => Promise.resolve(fakeParams()) }),
    )

    await expect(prewarm).rejects.toThrow('Method not supported')
    await expect(full).resolves.toBe('session')
    expect(onFallback).toHaveBeenCalledWith(TRANSACTION_FALLBACK_NOTICE)
    expect(signTxn).toHaveBeenCalledOnce()
  })

  it('rethrows dismissals without falling back', async () => {
    const sign = vi.fn<SignIn['sign']>().mockRejectedValue(new Error('Operation cancelled by user'))
    const signTxn = vi.fn<SignTxn>()
    vi.stubGlobal('fetch', mockFetch().mockResolvedValueOnce(okJson({ nonce: 'n' })))

    await expect(ensureSession(sessionInput({ sign, signTxn, getParams: () => Promise.resolve(fakeParams()) }))).rejects.toThrow(
      'Operation cancelled by user',
    )
    expect(signTxn).not.toHaveBeenCalled()
  })

  it('rethrows capability errors without a transaction signer', async () => {
    const sign = vi.fn<SignIn['sign']>().mockRejectedValue(new Error('Method not supported: signData'))
    vi.stubGlobal('fetch', mockFetch().mockResolvedValueOnce(okJson({ nonce: 'n' })))

    await expect(ensureSession(sessionInput({ sign }))).rejects.toThrow('Method not supported')
  })

  it('shares one in-flight sign-in per address', async () => {
    let resolveSign: ((value: { signature: Uint8Array; authenticatorData: Uint8Array }) => void) | undefined
    const sign = vi.fn<SignIn['sign']>().mockReturnValue(
      new Promise((resolve) => {
        resolveSign = resolve
      }),
    )
    const fetchMock = signInFlow('session')
    vi.stubGlobal('fetch', fetchMock)

    const first = ensureSession(sessionInput({ sign }))
    const second = ensureSession(sessionInput({ sign }))
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })
    required(resolveSign, 'sign-in did not reach the wallet')({ signature: new Uint8Array([1]), authenticatorData: new Uint8Array([2]) })

    await expect(Promise.all([first, second])).resolves.toStrictEqual(['session', 'session'])
    expect(sign).toHaveBeenCalledOnce()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('starts a new sign-in after the session is cleared and ignores the late old one', async () => {
    let resolveFirst: ((value: { signature: Uint8Array; authenticatorData: Uint8Array }) => void) | undefined
    const firstSign = vi.fn<SignIn['sign']>().mockReturnValue(
      new Promise((resolve) => {
        resolveFirst = resolve
      }),
    )
    const secondSign = vi.fn<SignIn['sign']>().mockResolvedValue({ signature: new Uint8Array([1]), authenticatorData: new Uint8Array([2]) })
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'first' }))
        .mockResolvedValueOnce(okJson({ nonce: 'second' }))
        .mockResolvedValueOnce(okJson({ token: 'second' }))
        .mockResolvedValueOnce(okJson({ token: 'first' })),
    )

    const first = ensureSession(sessionInput({ sign: firstSign }))
    clearSession()
    const second = ensureSession(sessionInput({ sign: secondSign }))

    await expect(second).resolves.toBe('second')
    required(
      resolveFirst,
      'first sign-in did not reach the wallet',
    )({
      signature: new Uint8Array([1]),
      authenticatorData: new Uint8Array([2]),
    })
    await expect(first).resolves.toBe('first')

    // The pre-clear sign-in must not overwrite the post-clear token.
    await expect(ensureSession(sessionInput({ sign: secondSign }))).resolves.toBe('second')
    expect(secondSign).toHaveBeenCalledOnce()
  })

  it('does not let a late sign-in overwrite the active address token', async () => {
    let resolveA: ((value: { signature: Uint8Array; authenticatorData: Uint8Array }) => void) | undefined
    const signA = vi.fn<SignIn['sign']>().mockReturnValue(
      new Promise((resolve) => {
        resolveA = resolve
      }),
    )
    const signB = vi.fn<SignIn['sign']>().mockResolvedValue({ signature: new Uint8Array([1]), authenticatorData: new Uint8Array([2]) })
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'a' }))
      .mockResolvedValueOnce(okJson({ nonce: 'b' }))
      .mockResolvedValueOnce(okJson({ token: 'token-b' }))
      .mockResolvedValueOnce(okJson({ token: 'token-a' }))
    vi.stubGlobal('fetch', fetchMock)

    const first = ensureSession(sessionInput({ address: 'ADDRESS-A', sign: signA }))
    const second = ensureSession(sessionInput({ address: 'ADDRESS-B', sign: signB }))
    await expect(second).resolves.toBe('token-b')
    required(
      resolveA,
      'sign-in for the first address did not reach the wallet',
    )({
      signature: new Uint8Array([1]),
      authenticatorData: new Uint8Array([2]),
    })
    await expect(first).resolves.toBe('token-a')

    await expect(ensureSession(sessionInput({ address: 'ADDRESS-B', sign: signB }))).resolves.toBe('token-b')
    expect(signB).toHaveBeenCalledOnce()
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it('clears only the requested address session', async () => {
    const sign = vi.fn<SignIn['sign']>().mockResolvedValue({ signature: new Uint8Array([1]), authenticatorData: new Uint8Array([2]) })
    vi.stubGlobal('fetch', signInFlow('first'))
    await expect(ensureSession(sessionInput({ sign, address: 'ADDRESS-A' }))).resolves.toBe('first')

    clearSession('ADDRESS-A')
    vi.stubGlobal('fetch', signInFlow('second'))
    await expect(ensureSession(sessionInput({ sign, address: 'ADDRESS-A' }))).resolves.toBe('second')
    expect(sign).toHaveBeenCalledTimes(2)
  })

  it('renews an expired cached token', async () => {
    const expired = tokenWithExp(Math.floor(Date.now() / 1000) - 60)
    const sign = vi.fn<SignIn['sign']>().mockResolvedValue({ signature: new Uint8Array([1]), authenticatorData: new Uint8Array([2]) })
    vi.stubGlobal('fetch', signInFlow(expired))
    await expect(ensureSession(sessionInput({ sign }))).resolves.toBe(expired)

    vi.stubGlobal('fetch', signInFlow('fresh'))
    await expect(ensureSession(sessionInput({ sign }))).resolves.toBe('fresh')
    expect(sign).toHaveBeenCalledTimes(2)
  })

  it('reuses a token whose expiry is still in the future', async () => {
    const valid = tokenWithExp(Math.floor(Date.now() / 1000) + 60)
    const sign = vi.fn<SignIn['sign']>().mockResolvedValue({ signature: new Uint8Array([1]), authenticatorData: new Uint8Array([2]) })
    const fetchMock = signInFlow(valid)
    vi.stubGlobal('fetch', fetchMock)

    await expect(ensureSession(sessionInput({ sign }))).resolves.toBe(valid)
    await expect(ensureSession(sessionInput({ sign }))).resolves.toBe(valid)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('reuses a token whose expiry cannot be decoded', async () => {
    const token = `header.${btoa('not json')}.signature`
    const sign = vi.fn<SignIn['sign']>().mockResolvedValue({ signature: new Uint8Array([1]), authenticatorData: new Uint8Array([2]) })
    const fetchMock = signInFlow(token)
    vi.stubGlobal('fetch', fetchMock)

    await expect(ensureSession(sessionInput({ sign }))).resolves.toBe(token)
    await expect(ensureSession(sessionInput({ sign }))).resolves.toBe(token)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('base64-encodes the SIWA request as UTF-8', async () => {
    const sign = vi.fn<SignIn['sign']>().mockResolvedValue({ signature: new Uint8Array([1]), authenticatorData: new Uint8Array([2]) })
    vi.stubGlobal('fetch', signInFlow('session'))

    await ensureSession(sessionInput({ sign, statement: 'Signé' }))
    const [payload] = required(sign.mock.calls[0], 'wallet was not asked to sign')
    const data = new TextDecoder().decode(Uint8Array.from(atob(payload), (char) => char.charCodeAt(0)))
    expect(data).toContain('Signé')
  })

  it('notifies before the transaction fallback', async () => {
    const onFallback = vi.fn<(message: string) => void>()
    const sign = vi
      .fn<SignIn['sign']>()
      .mockRejectedValue(new Error('ARC-60 signing is currently only supported via the Pera mobile wallet or the Pera extension.'))
    const signTxn = vi.fn<SignTxn>().mockResolvedValue(new Uint8Array([7]))
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'n' }))
        .mockResolvedValueOnce(okJson({ nonce: 'n' }))
        .mockResolvedValueOnce(okJson({ token: 'session' })),
    )

    await expect(
      ensureSession(sessionInput({ address: txnAddress, sign, signTxn, onFallback, getParams: () => Promise.resolve(fakeParams()) })),
    ).resolves.toBe('session')
    expect(onFallback).toHaveBeenCalledWith(TRANSACTION_FALLBACK_NOTICE)
    expect(signTxn).toHaveBeenCalledOnce()
  })

  it('uses the configured network when the wallet has no chain id', async () => {
    vi.stubEnv('VITE_ALGOD_NETWORK', 'testnet')
    const sign = vi.fn<SignIn['sign']>().mockResolvedValue({ signature: new Uint8Array([1]), authenticatorData: new Uint8Array([2]) })
    vi.stubGlobal('fetch', signInFlow('session'))

    await ensureSession(sessionInput({ sign, chainId: undefined }))
    const [payload] = required(sign.mock.calls[0], 'wallet was not asked to sign')
    const data = new TextDecoder().decode(Uint8Array.from(atob(payload), (char) => char.charCodeAt(0)))
    expect(data).toContain('"chain_id":"algorand:testnet"')
  })
})

function tokenWithExp(exp: number): string {
  const encode = (value: unknown): string => btoa(JSON.stringify(value)).split('+').join('-').split('/').join('_').split('=').join('')
  return `${encode({ alg: 'HS256' })}.${encode({ exp })}.signature`
}

const txnAddress = algosdk.generateAccount().addr.toString()

function fakeParams(): algosdk.SuggestedParams {
  return {
    fee: BigInt(0),
    minFee: BigInt(1000),
    firstValid: BigInt(1),
    lastValid: BigInt(1001),
    genesisID: 'testnet-v1.0',
    genesisHash: new Uint8Array(32),
  }
}

describe('adaptSignTransaction', () => {
  it('returns the first signed blob', async () => {
    const unsigned = new Uint8Array([0])
    const signTransactions = vi.fn<Parameters<typeof adaptSignTransaction>[0]>().mockResolvedValue([new Uint8Array([1, 2])])

    await expect(adaptSignTransaction(signTransactions)(unsigned)).resolves.toStrictEqual(new Uint8Array([1, 2]))
    expect(signTransactions).toHaveBeenCalledWith([unsigned], [0])
  })

  it('rejects empty results', async () => {
    const signTransactions = vi.fn<Parameters<typeof adaptSignTransaction>[0]>().mockResolvedValue([null])

    await expect(adaptSignTransaction(signTransactions)(new Uint8Array([0]))).rejects.toThrow('Sign-in failed')
  })
})

describe('signInWithTransaction', () => {
  afterEach(() => {
    clearSession()
    vi.unstubAllGlobals()
  })

  it('signs a zero self-payment carrying the challenge nonce', async () => {
    const seen: Uint8Array[] = []
    const signTxn = (unsigned: Uint8Array) => {
      seen.push(unsigned)
      return Promise.resolve(new Uint8Array([9, 9, 9]))
    }
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
      .mockResolvedValueOnce(okJson({ token: 'session' }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      signInWithTransaction({
        baseUrl: 'http://backend',
        address: txnAddress,
        signTxn,
        action: 'upload',
        getParams: () => Promise.resolve(fakeParams()),
      }),
    ).resolves.toBe('session')

    const unsigned = algosdk.decodeUnsignedTransaction(seen[0] ?? new Uint8Array())
    expect(unsigned.sender.toString()).toBe(txnAddress)
    expect(unsigned.payment?.receiver.toString()).toBe(txnAddress)
    expect(unsigned.payment?.amount).toBe(BigInt(0))
    expect(unsigned.fee).toBe(BigInt(0))
    expect(Buffer.from(unsigned.note).toString('utf8')).toBe(`kasakame login ${location.host} abc123`)

    const { calls } = fetchMock.mock
    expect(calls[1]?.[0]).toBe('http://backend/auth/verify-txn')
    const verifyInit = calls[1]?.[1]
    expect(verifyInit?.body).toContain(`"address":"${txnAddress}"`)
    expect(verifyInit?.body).toContain('"signedTxn":"CQkJ"')
  })

  it('reports an unreachable backend on challenge', async () => {
    vi.stubGlobal('fetch', mockFetch().mockResolvedValueOnce({ status: 500, json: () => Promise.resolve(null) }))

    await expect(
      signInWithTransaction({
        baseUrl: 'http://backend',
        address: txnAddress,
        signTxn: () => Promise.resolve(new Uint8Array([7])),
        action: 'upload',
        getParams: () => Promise.resolve(fakeParams()),
      }),
    ).rejects.toThrow('Could not start the upload')
  })

  it('reports a rejected proof on verify', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'n' }))
        .mockResolvedValueOnce({ status: 400, json: () => Promise.resolve(null) }),
    )

    await expect(
      signInWithTransaction({
        baseUrl: 'http://backend',
        address: txnAddress,
        signTxn: () => Promise.resolve(new Uint8Array([7])),
        action: 'upload',
        getParams: () => Promise.resolve(fakeParams()),
      }),
    ).rejects.toThrow('Sign-in failed')
    expect(logErrorMock).toHaveBeenCalledWith('auth-verify-txn', expect.any(Error), { path: '/auth/verify-txn', status: 400 })
  })

  it('reads live params by default', async () => {
    algodParamsMock.mockResolvedValue(fakeParams())
    const signTxn = () => Promise.resolve(new Uint8Array([7]))
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'n' }))
        .mockResolvedValueOnce(okJson({ token: 'session' })),
    )

    await expect(signInWithTransaction({ baseUrl: 'http://backend', address: txnAddress, signTxn, action: 'upload' })).resolves.toBe(
      'session',
    )
    expect(algodParamsMock).toHaveBeenCalledOnce()
  })
})

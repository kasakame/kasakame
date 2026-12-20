import { ScopeType } from '@txnlab/use-wallet'
import algosdk from 'algosdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FetchResult } from '../../test/fetch'
import { mockFetch } from '../../test/fetch'
import { required } from '../../test/required'
import { TRANSACTION_FALLBACK_NOTICE } from '../errors'
import type * as Log from '../log'
import { logDebug, logError } from '../log'
import type { SignIn, SignTxn } from './auth'
import {
  adaptSignData,
  adaptSignTransaction,
  checkSession,
  clearSession,
  ensureSession,
  logout,
  signIn,
  signInWithTransaction,
} from './auth'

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

const { algodParamsMock } = vi.hoisted(() => ({ algodParamsMock: vi.fn<() => Promise<algosdk.SuggestedParams>>() }))

vi.mock('../algorand', () => ({
  algorand: { client: { algod: { getTransactionParams: () => ({ do: () => algodParamsMock() }) } } },
}))

beforeEach(() => {
  clearSession()
  logDebugMock.mockClear()
  logErrorMock.mockClear()
})

afterEach(() => {
  clearSession()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

function okJson(json: unknown): { status: number; json: () => Promise<unknown> } {
  return { status: 200, json: () => Promise.resolve(json) }
}

function failed(status: number): { status: number; json: () => Promise<unknown> } {
  return { status, json: () => Promise.resolve({}) }
}

function makeSignIn(address: string, sign: SignIn['sign']): SignIn {
  return { baseUrl: 'http://backend', address, chainId: 'algorand:testnet', sign, statement: 'Sign in.', action: 'upload' }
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

  function signInFlow(address = 'ADDRESS') {
    return mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'n' }))
      .mockResolvedValueOnce(okJson({ address }))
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
        .mockResolvedValueOnce(failed(400)),
    )

    await expect(ensureSession(sessionInput())).rejects.toThrow('Sign-in failed')
    expect(logErrorMock).toHaveBeenCalledWith('auth-verify', expect.any(Error), { path: '/auth/verify', status: 400 })
  })

  it('sends credentials and reuses the known session for the same address without signing again', async () => {
    const sign = vi.fn<SignIn['sign']>().mockResolvedValue({ signature: new Uint8Array([1]), authenticatorData: new Uint8Array([2]) })
    const fetchMock = signInFlow()
    vi.stubGlobal('fetch', fetchMock)

    await expect(ensureSession(sessionInput({ sign }))).resolves.toBeUndefined()
    await expect(ensureSession(sessionInput({ sign }))).resolves.toBeUndefined()
    expect(sign).toHaveBeenCalledOnce()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ credentials: 'include', method: 'POST' })
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ credentials: 'include', method: 'POST' })
  })

  it('rejects a verification response without a usable address', async () => {
    for (const json of [null, 'oops', {}, { address: '' }, { address: 7 }]) {
      clearSession()
      vi.stubGlobal(
        'fetch',
        mockFetch()
          .mockResolvedValueOnce(okJson({ nonce: 'n' }))
          .mockResolvedValueOnce(okJson(json)),
      )
      await expect(ensureSession(sessionInput())).rejects.toThrow('Sign-in failed. Try again.')
    }
  })

  it('signs in fresh for a different address', async () => {
    const sign = vi.fn<SignIn['sign']>().mockResolvedValue({ signature: new Uint8Array([1]), authenticatorData: new Uint8Array([2]) })
    const fetchMock = signInFlow('ADDRESS-A')
    vi.stubGlobal('fetch', fetchMock)
    await expect(ensureSession(sessionInput({ sign, address: 'ADDRESS-A' }))).resolves.toBeUndefined()

    const secondFetch = signInFlow('ADDRESS-B')
    vi.stubGlobal('fetch', secondFetch)
    await expect(ensureSession(sessionInput({ sign, address: 'ADDRESS-B' }))).resolves.toBeUndefined()

    expect(sign).toHaveBeenCalledTimes(2)
    const challengeInit = secondFetch.mock.calls[0]?.[1]
    expect(challengeInit?.body).toContain('"address":"ADDRESS-B"')
    await ensureSession(sessionInput({ sign, address: 'ADDRESS-B' }))
    expect(secondFetch).toHaveBeenCalledTimes(2)
  })

  it('falls back to the transaction proof when message signing is unsupported', async () => {
    const sign = vi.fn<SignIn['sign']>().mockRejectedValue(new Error('Method not supported: signData'))
    const signTxn = vi.fn<SignTxn>().mockResolvedValue(new Uint8Array([7]))
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'n' }))
        .mockResolvedValueOnce(okJson({ nonce: 'n' }))
        .mockResolvedValueOnce(okJson({ address: txnAddress })),
    )

    await expect(
      ensureSession(sessionInput({ address: txnAddress, sign, signTxn, getParams: () => Promise.resolve(fakeParams()) })),
    ).resolves.toBeUndefined()
    expect(signTxn).toHaveBeenCalledOnce()

    await expect(
      ensureSession(sessionInput({ address: txnAddress, sign, signTxn, getParams: () => Promise.resolve(fakeParams()) })),
    ).resolves.toBeUndefined()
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
        .mockResolvedValueOnce(okJson({ address: txnAddress })),
    )

    await expect(
      ensureSession(sessionInput({ address: txnAddress, sign, signTxn, onFallback, getParams: () => Promise.resolve(fakeParams()) })),
    ).resolves.toBeUndefined()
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
        .mockResolvedValueOnce(okJson({ address: txnAddress })),
    )

    const prewarm = ensureSession(sessionInput({ address: txnAddress, sign: prewarmSign }))
    const full = ensureSession(
      sessionInput({ address: txnAddress, sign: fullSign, signTxn, onFallback, getParams: () => Promise.resolve(fakeParams()) }),
    )

    await expect(prewarm).rejects.toThrow('Method not supported')
    await expect(full).resolves.toBeUndefined()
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
    const fetchMock = signInFlow()
    vi.stubGlobal('fetch', fetchMock)

    const first = ensureSession(sessionInput({ sign }))
    const second = ensureSession(sessionInput({ sign }))
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })
    required(resolveSign, 'sign-in did not reach the wallet')({ signature: new Uint8Array([1]), authenticatorData: new Uint8Array([2]) })

    await expect(Promise.all([first, second])).resolves.toStrictEqual([undefined, undefined])
    expect(sign).toHaveBeenCalledOnce()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('cancels the old sign-in when the session is cleared and starts a new one', async () => {
    const firstSign = vi.fn<SignIn['sign']>()
    const secondSign = vi.fn<SignIn['sign']>().mockResolvedValue({ signature: new Uint8Array([1]), authenticatorData: new Uint8Array([2]) })
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'first' }))
        .mockResolvedValueOnce(okJson({ nonce: 'second' }))
        .mockResolvedValueOnce(okJson({ address: 'ADDRESS' })),
    )

    const first = ensureSession(sessionInput({ sign: firstSign }))
    clearSession()
    const second = ensureSession(sessionInput({ sign: secondSign }))

    await expect(second).resolves.toBeUndefined()
    await expect(first).rejects.toThrow('Sign-in cancelled.')
    expect(firstSign).not.toHaveBeenCalled()

    await expect(ensureSession(sessionInput({ sign: secondSign }))).resolves.toBeUndefined()
    expect(secondSign).toHaveBeenCalledOnce()
  })

  it('does not let a late sign-in overwrite the active address session', async () => {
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
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS-B' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS-A' }))
    vi.stubGlobal('fetch', fetchMock)

    const first = ensureSession(sessionInput({ address: 'ADDRESS-A', sign: signA }))
    const second = ensureSession(sessionInput({ address: 'ADDRESS-B', sign: signB }))
    await expect(second).resolves.toBeUndefined()
    required(
      resolveA,
      'sign-in for the first address did not reach the wallet',
    )({
      signature: new Uint8Array([1]),
      authenticatorData: new Uint8Array([2]),
    })
    await expect(first).resolves.toBeUndefined()

    await expect(ensureSession(sessionInput({ address: 'ADDRESS-B', sign: signB }))).resolves.toBeUndefined()
    expect(signB).toHaveBeenCalledOnce()
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it('clears only the requested address session', async () => {
    const sign = vi.fn<SignIn['sign']>().mockResolvedValue({ signature: new Uint8Array([1]), authenticatorData: new Uint8Array([2]) })
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'first' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS-A' }))
      .mockResolvedValueOnce(okJson({ nonce: 'second' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS-A' }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(ensureSession(sessionInput({ sign, address: 'ADDRESS-A' }))).resolves.toBeUndefined()

    clearSession('ADDRESS-B')
    await expect(ensureSession(sessionInput({ sign, address: 'ADDRESS-A' }))).resolves.toBeUndefined()
    expect(sign).toHaveBeenCalledOnce()

    clearSession('ADDRESS-A')
    await expect(ensureSession(sessionInput({ sign, address: 'ADDRESS-A' }))).resolves.toBeUndefined()
    expect(sign).toHaveBeenCalledTimes(2)
  })

  it('awaits an in-flight session check before signing in', async () => {
    let resolveMe: ((value: FetchResult) => void) | undefined
    const fetchMock = mockFetch().mockReturnValue(
      new Promise<FetchResult>((resolve) => {
        resolveMe = resolve
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const sign = vi.fn<SignIn['sign']>()

    const check = checkSession('http://backend', 'ADDRESS')
    const ensure = ensureSession(sessionInput({ sign }))
    required(resolveMe, 'session check was not requested')(okJson({ address: 'ADDRESS' }))

    await expect(check).resolves.toBe(true)
    await expect(ensure).resolves.toBeUndefined()
    expect(sign).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('reuses a session completed while an in-flight check runs', async () => {
    let resolveSign: ((value: { signature: Uint8Array; authenticatorData: Uint8Array }) => void) | undefined
    let resolveMe: ((value: FetchResult) => void) | undefined
    const sign = vi.fn<SignIn['sign']>().mockReturnValue(
      new Promise((resolve) => {
        resolveSign = resolve
      }),
    )
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'n' }))
      .mockReturnValueOnce(
        new Promise<FetchResult>((resolve) => {
          resolveMe = resolve
        }),
      )
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
    vi.stubGlobal('fetch', fetchMock)

    const first = ensureSession(sessionInput({ sign }))
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })
    const check = checkSession('http://backend', 'ADDRESS')
    const second = ensureSession(sessionInput({ sign }))
    required(resolveSign, 'sign-in did not reach the wallet')({ signature: new Uint8Array([1]), authenticatorData: new Uint8Array([2]) })
    await expect(first).resolves.toBeUndefined()
    required(resolveMe, 'session check was not requested')(failed(401))

    await expect(check).resolves.toBe(false)
    await expect(second).resolves.toBeUndefined()
    expect(sign).toHaveBeenCalledOnce()
  })

  it('signs in when an in-flight session check finds no session', async () => {
    let resolveMe: ((value: FetchResult) => void) | undefined
    const fetchMock = mockFetch()
      .mockReturnValueOnce(
        new Promise<FetchResult>((resolve) => {
          resolveMe = resolve
        }),
      )
      .mockResolvedValueOnce(okJson({ nonce: 'n' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
    vi.stubGlobal('fetch', fetchMock)
    const sign = vi.fn<SignIn['sign']>().mockResolvedValue({ signature: new Uint8Array([1]), authenticatorData: new Uint8Array([2]) })

    const check = checkSession('http://backend', 'ADDRESS')
    const ensure = ensureSession(sessionInput({ sign }))
    required(resolveMe, 'session check was not requested')(failed(401))

    await expect(check).resolves.toBe(false)
    await expect(ensure).resolves.toBeUndefined()
    expect(sign).toHaveBeenCalledOnce()
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('base64-encodes the SIWA request as UTF-8', async () => {
    const sign = vi.fn<SignIn['sign']>().mockResolvedValue({ signature: new Uint8Array([1]), authenticatorData: new Uint8Array([2]) })
    vi.stubGlobal('fetch', signInFlow())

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
        .mockResolvedValueOnce(okJson({ address: txnAddress })),
    )

    await expect(
      ensureSession(sessionInput({ address: txnAddress, sign, signTxn, onFallback, getParams: () => Promise.resolve(fakeParams()) })),
    ).resolves.toBeUndefined()
    expect(onFallback).toHaveBeenCalledWith(TRANSACTION_FALLBACK_NOTICE)
    expect(signTxn).toHaveBeenCalledOnce()
  })

  it('uses the configured network when the wallet has no chain id', async () => {
    vi.stubEnv('VITE_ALGOD_NETWORK', 'testnet')
    const sign = vi.fn<SignIn['sign']>().mockResolvedValue({ signature: new Uint8Array([1]), authenticatorData: new Uint8Array([2]) })
    vi.stubGlobal('fetch', signInFlow())

    await ensureSession(sessionInput({ sign, chainId: undefined }))
    const [payload] = required(sign.mock.calls[0], 'wallet was not asked to sign')
    const data = new TextDecoder().decode(Uint8Array.from(atob(payload), (char) => char.charCodeAt(0)))
    expect(data).toContain('"chain_id":"algorand:testnet"')
  })
})

describe('checkSession', () => {
  it('returns false for a blank URL or address without fetching', async () => {
    const fetchMock = mockFetch()
    vi.stubGlobal('fetch', fetchMock)

    await expect(checkSession('', 'ADDRESS')).resolves.toBe(false)
    await expect(checkSession('http://backend', '')).resolves.toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('detects an existing session for the address and skips sign-in', async () => {
    const fetchMock = mockFetch().mockResolvedValue(okJson({ address: 'ADDRESS' }))
    vi.stubGlobal('fetch', fetchMock)
    const sign = vi.fn<SignIn['sign']>()

    await expect(checkSession('http://backend', 'ADDRESS')).resolves.toBe(true)
    expect(fetchMock).toHaveBeenCalledWith('http://backend/me', { credentials: 'include' })
    await expect(
      ensureSession({
        baseUrl: 'http://backend',
        address: 'ADDRESS',
        chainId: 'algorand:testnet',
        sign,
        statement: 'Sign in.',
        action: 'upload',
      }),
    ).resolves.toBeUndefined()
    expect(sign).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('rejects missing and malformed sessions', async () => {
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(failed(401))
      .mockResolvedValueOnce(okJson({ address: 7 }))
      .mockResolvedValueOnce(okJson({ address: '' }))
      .mockResolvedValueOnce(okJson('oops'))
      .mockResolvedValueOnce(failed(503))
    vi.stubGlobal('fetch', fetchMock)

    await expect(checkSession('http://backend', 'ADDRESS')).resolves.toBe(false)
    await expect(checkSession('http://backend', 'ADDRESS')).resolves.toBe(false)
    await expect(checkSession('http://backend', 'ADDRESS')).resolves.toBe(false)
    await expect(checkSession('http://backend', 'ADDRESS')).resolves.toBe(false)
    await expect(checkSession('http://backend', 'ADDRESS')).resolves.toBe(false)
    expect(fetchMock).toHaveBeenCalledTimes(5)
    expect(logDebugMock).toHaveBeenCalledWith('auth-session', expect.any(Error))
  })

  it('revokes the cookie session when /me reports another address', async () => {
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ address: 'OTHER' }))
      .mockResolvedValueOnce(okJson({ ok: true }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(checkSession('http://backend', 'ADDRESS')).resolves.toBe(false)
    expect(fetchMock).toHaveBeenNthCalledWith(1, 'http://backend/me', { credentials: 'include' })
    expect(fetchMock).toHaveBeenNthCalledWith(2, 'http://backend/auth/logout', { method: 'POST', credentials: 'include' })
  })

  it('drops only pending checks for the cleared address', async () => {
    let resolveA: ((value: FetchResult) => void) | undefined
    let resolveB: ((value: FetchResult) => void) | undefined
    const fetchMock = mockFetch()
      .mockReturnValueOnce(
        new Promise<FetchResult>((resolve) => {
          resolveA = resolve
        }),
      )
      .mockReturnValueOnce(
        new Promise<FetchResult>((resolve) => {
          resolveB = resolve
        }),
      )
    vi.stubGlobal('fetch', fetchMock)

    const checkA = checkSession('http://backend', 'ADDRESS-A')
    const checkB = checkSession('http://backend', 'ADDRESS-B')
    clearSession('ADDRESS-A')
    required(resolveA, 'session check A was not requested')(okJson({ address: 'ADDRESS-A' }))
    required(resolveB, 'session check B was not requested')(okJson({ address: 'ADDRESS-B' }))

    await expect(checkA).resolves.toBe(false)
    await expect(checkB).resolves.toBe(true)
  })

  it('clears a matching local session when /me reports another address', async () => {
    const sign = vi.fn<SignIn['sign']>().mockResolvedValue({ signature: new Uint8Array([1]), authenticatorData: new Uint8Array([2]) })
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'n' }))
        .mockResolvedValueOnce(okJson({ address: 'ADDRESS' })),
    )
    await ensureSession({
      baseUrl: 'http://backend',
      address: 'ADDRESS',
      chainId: 'algorand:testnet',
      sign,
      statement: 'Sign in.',
      action: 'upload',
    })

    const checkFetch = mockFetch().mockResolvedValue(okJson({ address: 'OTHER' }))
    vi.stubGlobal('fetch', checkFetch)
    await expect(checkSession('http://backend', 'ADDRESS')).resolves.toBe(false)

    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'n' }))
        .mockResolvedValueOnce(okJson({ address: 'ADDRESS' })),
    )
    await ensureSession({
      baseUrl: 'http://backend',
      address: 'ADDRESS',
      chainId: 'algorand:testnet',
      sign,
      statement: 'Sign in.',
      action: 'upload',
    })
    expect(sign).toHaveBeenCalledTimes(2)
  })

  it('returns false on a network failure', async () => {
    const fetchMock = mockFetch().mockRejectedValue(new Error('offline'))
    vi.stubGlobal('fetch', fetchMock)

    await expect(checkSession('http://backend', 'ADDRESS')).resolves.toBe(false)
    expect(logDebugMock).toHaveBeenCalledWith('auth-session', expect.any(Error))
  })

  it('dedupes concurrent checks for the same address', async () => {
    let resolveMe: ((value: FetchResult) => void) | undefined
    const fetchMock = mockFetch().mockReturnValue(
      new Promise<FetchResult>((resolve) => {
        resolveMe = resolve
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const first = checkSession('http://backend', 'ADDRESS')
    const second = checkSession('http://backend', 'ADDRESS')
    required(resolveMe, 'session check was not requested')(okJson({ address: 'ADDRESS' }))

    await expect(Promise.all([first, second])).resolves.toStrictEqual([true, true])
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('ignores a late check after the session is cleared or the address changes', async () => {
    let resolveMe: ((value: FetchResult) => void) | undefined
    const fetchMock = mockFetch().mockReturnValue(
      new Promise<FetchResult>((resolve) => {
        resolveMe = resolve
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const first = checkSession('http://backend', 'ADDRESS-A')
    clearSession()
    const second = checkSession('http://backend', 'ADDRESS-A')
    required(resolveMe, 'session check was not requested')(okJson({ address: 'ADDRESS-A' }))

    await expect(Promise.all([first, second])).resolves.toStrictEqual([false, true])
  })

  it('does not let a late check override another active address', async () => {
    let resolveMe: ((value: FetchResult) => void) | undefined
    const fetchMock = mockFetch()
      .mockReturnValueOnce(
        new Promise<FetchResult>((resolve) => {
          resolveMe = resolve
        }),
      )
      .mockResolvedValueOnce(okJson({ nonce: 'b' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS-B' }))
    vi.stubGlobal('fetch', fetchMock)

    const check = checkSession('http://backend', 'ADDRESS-A')
    await ensureSession({
      baseUrl: 'http://backend',
      address: 'ADDRESS-B',
      chainId: 'algorand:testnet',
      sign: () => Promise.resolve({ signature: new Uint8Array([1]), authenticatorData: new Uint8Array([2]) }),
      statement: 'Sign in.',
      action: 'upload',
    })
    required(resolveMe, 'session check was not requested')(okJson({ address: 'ADDRESS-A' }))

    await expect(check).resolves.toBe(false)
  })

  it('clears a known local session when /me returns 401', async () => {
    const sign = vi.fn<SignIn['sign']>().mockResolvedValue({ signature: new Uint8Array([1]), authenticatorData: new Uint8Array([2]) })
    const signFlow = () =>
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'n' }))
        .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
    vi.stubGlobal('fetch', signFlow())
    const input: SignIn = {
      baseUrl: 'http://backend',
      address: 'ADDRESS',
      chainId: 'algorand:testnet',
      sign,
      statement: 'Sign in.',
      action: 'upload',
    }
    await ensureSession(input)

    vi.stubGlobal('fetch', mockFetch().mockResolvedValue(failed(401)))
    await expect(checkSession('http://backend', 'ADDRESS')).resolves.toBe(false)
    vi.stubGlobal('fetch', signFlow())
    await ensureSession(input)
    expect(sign).toHaveBeenCalledTimes(2)
  })

  it('keeps a known local session when /me fails transiently', async () => {
    const sign = vi.fn<SignIn['sign']>().mockResolvedValue({ signature: new Uint8Array([1]), authenticatorData: new Uint8Array([2]) })
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'n' }))
        .mockResolvedValueOnce(okJson({ address: 'ADDRESS' })),
    )
    const input: SignIn = {
      baseUrl: 'http://backend',
      address: 'ADDRESS',
      chainId: 'algorand:testnet',
      sign,
      statement: 'Sign in.',
      action: 'upload',
    }
    await ensureSession(input)

    vi.stubGlobal('fetch', mockFetch().mockResolvedValue(failed(503)))
    await expect(checkSession('http://backend', 'ADDRESS')).resolves.toBe(false)
    expect(logDebugMock).toHaveBeenCalledWith('auth-session', expect.any(Error))
    await expect(ensureSession(input)).resolves.toBeUndefined()
    expect(sign).toHaveBeenCalledOnce()
  })

  it('waits for an in-flight logout before checking the session', async () => {
    let resolveLogout: ((value: FetchResult) => void) | undefined
    const fetchMock = mockFetch()
      .mockReturnValueOnce(
        new Promise<FetchResult>((resolve) => {
          resolveLogout = resolve
        }),
      )
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
    vi.stubGlobal('fetch', fetchMock)

    const logoutDone = logout('http://backend')
    const check = checkSession('http://backend', 'ADDRESS')
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('http://backend/auth/logout')
    required(resolveLogout, 'logout was not requested')(okJson({ ok: true }))

    await expect(logoutDone).resolves.toBeUndefined()
    await expect(check).resolves.toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1]?.[0]).toBe('http://backend/me')
  })
})

describe('logout', () => {
  it('clears the local session and posts to /auth/logout with credentials', async () => {
    const sign = vi.fn<SignIn['sign']>().mockResolvedValue({ signature: new Uint8Array([1]), authenticatorData: new Uint8Array([2]) })
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'n' }))
        .mockResolvedValueOnce(okJson({ address: 'ADDRESS' })),
    )
    const input: SignIn = {
      baseUrl: 'http://backend',
      address: 'ADDRESS',
      chainId: 'algorand:testnet',
      sign,
      statement: 'Sign in.',
      action: 'upload',
    }
    await ensureSession(input)

    const logoutFetch = mockFetch().mockResolvedValue(okJson({ ok: true }))
    vi.stubGlobal('fetch', logoutFetch)
    await logout('http://backend')

    expect(logoutFetch).toHaveBeenCalledWith('http://backend/auth/logout', { method: 'POST', credentials: 'include' })
    expect(logoutFetch.mock.calls[0]?.[1]?.headers).toBeUndefined()
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'n' }))
        .mockResolvedValueOnce(okJson({ address: 'ADDRESS' })),
    )
    await ensureSession(input)
    expect(sign).toHaveBeenCalledTimes(2)
  })

  it('uses the configured backend URL by default and skips requests when unconfigured', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://env-backend')
    const fetchMock = mockFetch().mockResolvedValue(okJson({ ok: true }))
    vi.stubGlobal('fetch', fetchMock)
    await logout()
    expect(fetchMock).toHaveBeenCalledWith('http://env-backend/auth/logout', { method: 'POST', credentials: 'include' })

    vi.stubEnv('VITE_BACKEND_URL', '')
    fetchMock.mockClear()
    await logout()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('logs logout failures without throwing', async () => {
    vi.stubGlobal('fetch', mockFetch().mockResolvedValueOnce(failed(503)))
    await expect(logout('http://backend')).resolves.toBeUndefined()
    expect(logDebugMock).toHaveBeenCalledWith('auth-logout', expect.any(Error))

    const failure = new Error('offline')
    vi.stubGlobal('fetch', mockFetch().mockRejectedValueOnce(failure))
    await expect(logout('http://backend')).resolves.toBeUndefined()
    expect(logDebugMock).toHaveBeenLastCalledWith('auth-logout', failure)
  })

  it('shares one in-flight logout request', async () => {
    let resolveLogout: ((value: FetchResult) => void) | undefined
    const fetchMock = mockFetch().mockReturnValue(
      new Promise<FetchResult>((resolve) => {
        resolveLogout = resolve
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const first = logout('http://backend')
    const second = logout('http://backend')
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    required(resolveLogout, 'logout was not requested')(okJson({ ok: true }))

    await expect(Promise.all([first, second])).resolves.toStrictEqual([undefined, undefined])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('aborts an in-flight sign-in and waits for it before posting logout', async () => {
    const sign = vi.fn<SignIn['sign']>().mockReturnValue(new Promise<{ signature: Uint8Array; authenticatorData: Uint8Array }>(() => {}))
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'n' }))
      .mockResolvedValueOnce(okJson({ ok: true }))
    vi.stubGlobal('fetch', fetchMock)

    const pending = ensureSession({
      baseUrl: 'http://backend',
      address: 'ADDRESS',
      chainId: 'algorand:testnet',
      sign,
      statement: 'Sign in.',
      action: 'upload',
    })
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const logoutDone = logout('http://backend')

    await expect(pending).rejects.toThrow('Sign-in cancelled.')
    await expect(logoutDone).resolves.toBeUndefined()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1]).toStrictEqual(['http://backend/auth/logout', { method: 'POST', credentials: 'include' }])
  })

  it('waits for an in-flight logout before signing in', async () => {
    let resolveLogout: ((value: FetchResult) => void) | undefined
    const sign = vi.fn<SignIn['sign']>().mockResolvedValue({ signature: new Uint8Array([1]), authenticatorData: new Uint8Array([2]) })
    const fetchMock = mockFetch()
      .mockReturnValueOnce(
        new Promise<FetchResult>((resolve) => {
          resolveLogout = resolve
        }),
      )
      .mockResolvedValueOnce(okJson({ nonce: 'n' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
    vi.stubGlobal('fetch', fetchMock)

    const logoutDone = logout('http://backend')
    const ensure = ensureSession({
      baseUrl: 'http://backend',
      address: 'ADDRESS',
      chainId: 'algorand:testnet',
      sign,
      statement: 'Sign in.',
      action: 'upload',
    })
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    required(resolveLogout, 'logout was not requested')(okJson({ ok: true }))

    await expect(logoutDone).resolves.toBeUndefined()
    await expect(ensure).resolves.toBeUndefined()
    expect(sign).toHaveBeenCalledOnce()
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('waits for a logout that starts during an in-flight session check', async () => {
    let resolveMe: ((value: FetchResult) => void) | undefined
    let resolveLogout: ((value: FetchResult) => void) | undefined
    const sign = vi.fn<SignIn['sign']>().mockResolvedValue({ signature: new Uint8Array([1]), authenticatorData: new Uint8Array([2]) })
    const fetchMock = mockFetch()
      .mockReturnValueOnce(
        new Promise<FetchResult>((resolve) => {
          resolveMe = resolve
        }),
      )
      .mockReturnValueOnce(
        new Promise<FetchResult>((resolve) => {
          resolveLogout = resolve
        }),
      )
      .mockResolvedValueOnce(okJson({ nonce: 'n' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
    vi.stubGlobal('fetch', fetchMock)

    const check = checkSession('http://backend', 'ADDRESS')
    const ensure = ensureSession({
      baseUrl: 'http://backend',
      address: 'ADDRESS',
      chainId: 'algorand:testnet',
      sign,
      statement: 'Sign in.',
      action: 'upload',
    })
    const logoutDone = logout('http://backend')
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })
    required(resolveMe, 'session check was not requested')(failed(401))
    await expect(check).resolves.toBe(false)
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    required(resolveLogout, 'logout was not requested')(okJson({ ok: true }))

    await expect(logoutDone).resolves.toBeUndefined()
    await expect(ensure).resolves.toBeUndefined()
    expect(sign).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('drops an ensureSession replaced by another address during a session check', async () => {
    let resolveMe: ((value: FetchResult) => void) | undefined
    const signA = vi.fn<SignIn['sign']>()
    const signB = vi.fn<SignIn['sign']>().mockResolvedValue({ signature: new Uint8Array([1]), authenticatorData: new Uint8Array([2]) })
    const fetchMock = mockFetch()
      .mockReturnValueOnce(
        new Promise<FetchResult>((resolve) => {
          resolveMe = resolve
        }),
      )
      .mockResolvedValueOnce(okJson({ nonce: 'b' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS-B' }))
    vi.stubGlobal('fetch', fetchMock)

    const check = checkSession('http://backend', 'ADDRESS-A')
    const ensureA = ensureSession(makeSignIn('ADDRESS-A', signA))
    const ensureB = ensureSession(makeSignIn('ADDRESS-B', signB))
    await expect(ensureB).resolves.toBeUndefined()
    required(resolveMe, 'session check was not requested')(failed(401))
    await expect(check).resolves.toBe(false)

    await expect(ensureA).resolves.toBeUndefined()
    expect(signA).not.toHaveBeenCalled()
    expect(signB).toHaveBeenCalledOnce()
  })

  it('aborts only the cleared address in-flight sign-in', async () => {
    let resolveB: ((value: { signature: Uint8Array; authenticatorData: Uint8Array }) => void) | undefined
    const signA = vi.fn<SignIn['sign']>().mockReturnValue(new Promise<{ signature: Uint8Array; authenticatorData: Uint8Array }>(() => {}))
    const signB = vi.fn<SignIn['sign']>().mockReturnValue(
      new Promise((resolve) => {
        resolveB = resolve
      }),
    )
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'a' }))
      .mockResolvedValueOnce(okJson({ nonce: 'b' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS-B' }))
    vi.stubGlobal('fetch', fetchMock)

    const pendingA = ensureSession(makeSignIn('ADDRESS-A', signA))
    const pendingB = ensureSession(makeSignIn('ADDRESS-B', signB))
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })
    clearSession('ADDRESS-A')
    await expect(pendingA).rejects.toThrow('Sign-in cancelled.')
    required(
      resolveB,
      'sign-in B did not reach the wallet',
    )({
      signature: new Uint8Array([1]),
      authenticatorData: new Uint8Array([2]),
    })

    await expect(pendingB).resolves.toBeUndefined()
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(fetchMock.mock.calls[2]?.[1]?.signal?.aborted).toBe(false)
    await expect(ensureSession(makeSignIn('ADDRESS-B', signB))).resolves.toBeUndefined()
    expect(signB).toHaveBeenCalledOnce()
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })
})

describe('signIn', () => {
  it('requires a usable verified address', async () => {
    for (const json of [null, {}, { address: '' }]) {
      clearSession()
      vi.stubGlobal(
        'fetch',
        mockFetch()
          .mockResolvedValueOnce(okJson({ nonce: 'n' }))
          .mockResolvedValueOnce(okJson(json)),
      )
      await expect(
        signIn({
          baseUrl: 'http://backend',
          address: 'ADDRESS',
          chainId: 'algorand:testnet',
          sign: () => Promise.resolve({ signature: new Uint8Array([1]), authenticatorData: new Uint8Array([2]) }),
          statement: 'Sign in.',
          action: 'upload',
        }),
      ).rejects.toThrow('Sign-in failed. Try again.')
    }
  })

  it('rejects without prompting when the signal is already aborted', async () => {
    const sign = vi.fn<SignIn['sign']>()
    vi.stubGlobal('fetch', mockFetch().mockResolvedValueOnce(okJson({ nonce: 'n' })))
    const controller = new AbortController()
    controller.abort()

    await expect(
      signIn(
        {
          baseUrl: 'http://backend',
          address: 'ADDRESS',
          chainId: 'algorand:testnet',
          sign,
          statement: 'Sign in.',
          action: 'upload',
        },
        controller.signal,
      ),
    ).rejects.toThrow('Sign-in cancelled.')
    expect(sign).not.toHaveBeenCalled()
  })
})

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
  it('signs a zero self-payment carrying the challenge nonce', async () => {
    const seen: Uint8Array[] = []
    const signTxn = (unsigned: Uint8Array) => {
      seen.push(unsigned)
      return Promise.resolve(new Uint8Array([9, 9, 9]))
    }
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
      .mockResolvedValueOnce(okJson({ address: txnAddress }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      signInWithTransaction({
        baseUrl: 'http://backend',
        address: txnAddress,
        signTxn,
        action: 'upload',
        getParams: () => Promise.resolve(fakeParams()),
      }),
    ).resolves.toBeUndefined()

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
    expect(verifyInit?.credentials).toBe('include')
  })

  it('reports an unreachable backend on challenge', async () => {
    vi.stubGlobal('fetch', mockFetch().mockResolvedValueOnce(failed(500)))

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
        .mockResolvedValueOnce(failed(400)),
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
        .mockResolvedValueOnce(okJson({ address: txnAddress })),
    )

    await expect(
      signInWithTransaction({ baseUrl: 'http://backend', address: txnAddress, signTxn, action: 'upload' }),
    ).resolves.toBeUndefined()
    expect(algodParamsMock).toHaveBeenCalledOnce()
  })
})

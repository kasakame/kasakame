import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockFetch } from '../../test/fetch'
import type * as Log from '../log'
import { logError } from '../log'
import { clearSession } from './auth'
import type { ImageUpload, MetadataUpload } from './uploads'
import { uploadAvatar, uploadCover, uploadMetadata } from './uploads'

const logErrorMock = vi.mocked(logError)

vi.mock('../log', async (importOriginal) => {
  const actual = await importOriginal<typeof Log>()
  return {
    ...actual,
    logError: vi.fn<typeof logError>(),
  }
})

beforeEach(() => {
  logErrorMock.mockClear()
})

function failureText(error: unknown): string {
  return error instanceof Error ? `${error.message} ${String(error.cause)}` : String(error)
}

function uploadInput(overrides: Partial<ImageUpload> = {}): ImageUpload {
  return {
    baseUrl: 'http://backend',
    address: 'ADDRESS',
    chainId: 'algorand:testnet',
    sign: () => Promise.resolve({ signature: new Uint8Array([1, 2, 3]), authenticatorData: new Uint8Array([4, 5, 6]) }),
    file: new File(['bytes'], 'cover.png', { type: 'image/png' }),
    ...overrides,
  }
}

function okJson(json: unknown): { status: number; json: () => Promise<unknown> } {
  return { status: 200, json: () => Promise.resolve(json) }
}

describe('uploadCover', () => {
  afterEach(() => {
    clearSession()
    vi.unstubAllGlobals()
  })

  it('signs in and returns the ipfs URI', async () => {
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce(okJson({ cid: 'QmCover' }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(uploadCover(uploadInput())).resolves.toBe('ipfs://QmCover')
    const { calls } = fetchMock.mock
    expect(calls[0]?.[0]).toBe('http://backend/auth/challenge')
    expect(calls[2]?.[0]).toBe('http://backend/uploads?filename=cover.png')
    const verifyInit = calls[1]?.[1]
    expect(verifyInit?.body).toContain('\\"nonce\\":\\"abc123\\"')
    expect(verifyInit?.body).toContain('\\"chain_id\\":\\"algorand:testnet\\"')
    // [4, 5, 6] in base64.
    expect(verifyInit?.body).toContain('"authenticatorData":"BAUG"')
    const uploadInit = calls[2]?.[1]
    expect(uploadInit).toMatchObject({ credentials: 'include', headers: { 'content-type': 'image/png' } })
    expect(uploadInit?.body).toBeInstanceOf(File)
  })

  it('signs canonical SIWA carrying the nonce', async () => {
    const payloads: string[] = []
    const sign = (payload: string) => {
      payloads.push(payload)
      return Promise.resolve({ signature: new Uint8Array([1, 2, 3]), authenticatorData: new Uint8Array([4, 5, 6]) })
    }
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
        .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
        .mockResolvedValueOnce(okJson({ cid: 'QmCover' })),
    )

    await uploadCover(uploadInput({ sign }))
    expect(payloads).toHaveLength(1)
    const siwa: unknown = JSON.parse(atob(String(payloads[0])))
    expect(siwa).toMatchObject({
      account_address: 'ADDRESS',
      type: 'ed25519',
      version: '1',
      nonce: 'abc123',
      chain_id: 'algorand:testnet',
      domain: location.host,
      uri: location.origin,
    })
  })

  it('falls back to localnet without a chain id', async () => {
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce(okJson({ cid: 'QmCover' }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(uploadCover(uploadInput({ chainId: undefined }))).resolves.toBe('ipfs://QmCover')
    const { calls } = fetchMock.mock
    const verifyInit = calls[1]?.[1]
    expect(verifyInit?.body).toContain('\\"chain_id\\":\\"algorand:localnet\\"')
  })

  it('encodes special characters in the filename', async () => {
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce(okJson({ cid: 'QmCover' }))
    vi.stubGlobal('fetch', fetchMock)

    await uploadCover(uploadInput({ file: new File(['bytes'], 'Kyogre art (1).png', { type: 'image/png' }) }))
    const { calls } = fetchMock.mock
    expect(calls[2]?.[0]).toBe('http://backend/uploads?filename=Kyogre%20art%20(1).png')
  })

  it('reuses the session across uploads', async () => {
    let signCalls = 0
    const sign = (_payload: string) => {
      signCalls += 1
      return Promise.resolve({ signature: new Uint8Array([1, 2, 3]), authenticatorData: new Uint8Array([4, 5, 6]) })
    }
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
        .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
        .mockResolvedValueOnce(okJson({ cid: 'QmCover' }))
        .mockResolvedValueOnce(okJson({ cid: 'QmCover2' })),
    )

    await expect(uploadCover(uploadInput({ sign }))).resolves.toBe('ipfs://QmCover')
    await expect(uploadCover(uploadInput({ sign }))).resolves.toBe('ipfs://QmCover2')
    expect(signCalls).toBe(1)
  })

  it('clears an expired session and signs in again', async () => {
    let signCalls = 0
    const sign = (_payload: string) => {
      signCalls += 1
      return Promise.resolve({ signature: new Uint8Array([1, 2, 3]), authenticatorData: new Uint8Array([4, 5, 6]) })
    }
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
        .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
        .mockResolvedValueOnce({ status: 401, json: () => Promise.resolve({}) }),
    )

    await expect(uploadCover(uploadInput({ sign }))).rejects.toThrow('Session expired')
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
        .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
        .mockResolvedValueOnce(okJson({ cid: 'QmCover' })),
    )
    await expect(uploadCover(uploadInput({ sign }))).resolves.toBe('ipfs://QmCover')
    expect(signCalls).toBe(2)
  })

  it('sends the wallet signature as base64', async () => {
    const sign = () => Promise.resolve({ signature: Uint8Array.from([72, 69, 76, 76, 79]), authenticatorData: new Uint8Array([4, 5, 6]) })
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce(okJson({ cid: 'QmCover' }))
    vi.stubGlobal('fetch', fetchMock)

    await uploadCover(uploadInput({ sign }))
    const { calls } = fetchMock.mock
    const verifyInit = calls[1]?.[1]
    // 'HELLO' in base64.
    expect(verifyInit?.body).toContain('SEVMTE8=')
  })

  it('throws when the backend is not configured', async () => {
    await expect(uploadCover(uploadInput({ baseUrl: '' }))).rejects.toThrow('VITE_BACKEND_URL')
  })

  it('throws when the challenge is unreachable', async () => {
    vi.stubGlobal('fetch', mockFetch().mockRejectedValue(new Error('offline')))
    await expect(uploadCover(uploadInput())).rejects.toThrow('Could not start the upload')
  })

  it('throws on a malformed challenge', async () => {
    vi.stubGlobal('fetch', mockFetch().mockResolvedValue({ status: 200, json: () => Promise.reject(new Error('not json')) }))
    await expect(uploadCover(uploadInput())).rejects.toThrow('Could not start the upload')
  })

  it('throws when verification fails', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
        .mockResolvedValueOnce({ status: 400, json: () => Promise.resolve({}) }),
    )
    await expect(uploadCover(uploadInput())).rejects.toThrow('Sign-in failed')
  })

  it('throws on a malformed session', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
        .mockResolvedValueOnce(okJson({})),
    )
    await expect(uploadCover(uploadInput())).rejects.toThrow('Sign-in failed')
  })

  it('normalizes wallet rejections', async () => {
    vi.stubGlobal('fetch', mockFetch().mockResolvedValue(okJson({ nonce: 'abc123' })))
    const sign = () => Promise.reject(new Error('rejected in wallet'))
    await expect(uploadCover(uploadInput({ sign }))).rejects.toThrow('Signature rejected in your wallet.')
  })

  it('logs a pinning failure without file contents', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
        .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
        .mockResolvedValueOnce({ status: 502, json: () => Promise.resolve({}) }),
    )
    const file = new File(['SECRET-COVER-BYTES'], 'cover.png', { type: 'image/png' })

    await expect(uploadCover(uploadInput({ file }))).rejects.toThrow('Pinning failed. Try again.')
    const logged = logErrorMock.mock.calls[logErrorMock.mock.calls.length - 1]?.[1]
    expect(logged).toBeInstanceOf(Error)
    expect(failureText(logged)).not.toContain('SECRET-COVER-BYTES')
  })

  it('throws on a malformed pin response', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
        .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
        .mockResolvedValueOnce(okJson({})),
    )
    await expect(uploadCover(uploadInput())).rejects.toThrow('Pinning failed. Try again.')
  })

  it('throws and logs when the upload is unreachable', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
        .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
        .mockRejectedValueOnce(new Error('offline')),
    )
    await expect(uploadCover(uploadInput())).rejects.toThrow('Is the backend reachable?')
    expect(logErrorMock).toHaveBeenLastCalledWith('upload-cover', expect.any(Error))
    expect(logErrorMock.mock.calls[logErrorMock.mock.calls.length - 1]).toHaveLength(2)
  })
})

describe('uploadAvatar', () => {
  afterEach(() => {
    clearSession()
    vi.unstubAllGlobals()
  })

  it('signs in and returns the avatar CID from the avatar preset', async () => {
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce(okJson({ cid: 'QmAvatar' }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(uploadAvatar(uploadInput({ file: new File(['bytes'], 'me.png', { type: 'image/png' }) }))).resolves.toBe('QmAvatar')
    const { calls } = fetchMock.mock
    expect(calls[2]?.[0]).toBe('http://backend/uploads?kind=avatar&filename=me.png')
    expect(calls[2]?.[1]).toMatchObject({ credentials: 'include', headers: { 'content-type': 'image/png' } })
  })

  it('logs avatar upload failures', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
        .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
        .mockResolvedValueOnce({ status: 502, json: () => Promise.resolve({}) }),
    )

    await expect(uploadAvatar(uploadInput())).rejects.toThrow('Pinning failed. Try again.')
    expect(logErrorMock).toHaveBeenLastCalledWith('upload-avatar', expect.any(Error))
  })
})

function metadataInput(overrides: Partial<MetadataUpload> = {}): MetadataUpload {
  return {
    baseUrl: 'http://backend',
    address: 'ADDRESS',
    chainId: 'algorand:testnet',
    sign: () => Promise.resolve({ signature: new Uint8Array([1, 2, 3]), authenticatorData: new Uint8Array([4, 5, 6]) }),
    name: 'Kyogre',
    description: 'A story',
    image: 'ipfs://QmCover',
    category: 'Games',
    ...overrides,
  }
}

describe('uploadMetadata', () => {
  afterEach(() => {
    clearSession()
    vi.unstubAllGlobals()
  })

  it('pins metadata and returns the ipfs URI', async () => {
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce(okJson({ cid: 'QmMeta' }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(uploadMetadata(metadataInput())).resolves.toBe('ipfs://QmMeta')
    const { calls } = fetchMock.mock
    expect(calls[2]?.[0]).toBe('http://backend/uploads/metadata')
    const metaInit = calls[2]?.[1]
    expect(metaInit).toMatchObject({ credentials: 'include', headers: { 'content-type': 'application/json' } })
    expect(metaInit?.body).toStrictEqual(
      JSON.stringify({ name: 'Kyogre', image: 'ipfs://QmCover', description: 'A story', category: 'Games' }),
    )
  })

  it('omits blank optional fields', async () => {
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce(okJson({ cid: 'QmMeta' }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(uploadMetadata(metadataInput({ description: '', category: '' }))).resolves.toBe('ipfs://QmMeta')
    const { calls } = fetchMock.mock
    const metaInit = calls[2]?.[1]
    expect(metaInit?.body).toStrictEqual(JSON.stringify({ name: 'Kyogre', image: 'ipfs://QmCover' }))
  })

  it('falls back to localnet without a chain id', async () => {
    const payloads: string[] = []
    const sign = (payload: string) => {
      payloads.push(payload)
      return Promise.resolve({ signature: new Uint8Array([1, 2, 3]), authenticatorData: new Uint8Array([4, 5, 6]) })
    }
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
        .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
        .mockResolvedValueOnce(okJson({ cid: 'QmMeta' })),
    )

    await uploadMetadata(metadataInput({ chainId: undefined, sign }))
    const siwa: unknown = JSON.parse(atob(String(payloads[0])))
    expect(siwa).toMatchObject({ chain_id: 'algorand:localnet' })
  })

  it('throws when the backend is not configured', async () => {
    await expect(uploadMetadata(metadataInput({ baseUrl: '' }))).rejects.toThrow('VITE_BACKEND_URL')
  })

  it('throws when the challenge is unreachable', async () => {
    vi.stubGlobal('fetch', mockFetch().mockRejectedValue(new Error('offline')))
    await expect(uploadMetadata(metadataInput())).rejects.toThrow('Could not start the metadata upload')
  })

  it('throws on a malformed challenge', async () => {
    vi.stubGlobal('fetch', mockFetch().mockResolvedValue({ status: 200, json: () => Promise.reject(new Error('not json')) }))
    await expect(uploadMetadata(metadataInput())).rejects.toThrow('Could not start the metadata upload')
  })

  it('throws when verification fails', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
        .mockResolvedValueOnce({ status: 400, json: () => Promise.resolve({}) }),
    )
    await expect(uploadMetadata(metadataInput())).rejects.toThrow('Sign-in failed')
  })

  it('normalizes wallet rejections', async () => {
    vi.stubGlobal('fetch', mockFetch().mockResolvedValue(okJson({ nonce: 'abc123' })))
    const sign = () => Promise.reject(new Error('rejected in wallet'))
    await expect(uploadMetadata(metadataInput({ sign }))).rejects.toThrow('Signature rejected in your wallet.')
  })

  it('throws when pinning fails', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
        .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
        .mockResolvedValueOnce({ status: 502, json: () => Promise.resolve({}) }),
    )
    await expect(uploadMetadata(metadataInput())).rejects.toThrow('Metadata pinning failed. Try again.')
  })

  it('throws and logs when the upload is unreachable', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
        .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
        .mockRejectedValueOnce(new Error('offline')),
    )
    await expect(uploadMetadata(metadataInput())).rejects.toThrow('Is the backend reachable?')
    expect(logErrorMock).toHaveBeenLastCalledWith('upload-metadata', expect.any(Error))
    expect(logErrorMock.mock.calls[logErrorMock.mock.calls.length - 1]).toHaveLength(2)
  })

  it('clears an expired session and signs in again', async () => {
    let signCalls = 0
    const sign = (_payload: string) => {
      signCalls += 1
      return Promise.resolve({ signature: new Uint8Array([1, 2, 3]), authenticatorData: new Uint8Array([4, 5, 6]) })
    }
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
        .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
        .mockResolvedValueOnce({ status: 401, json: () => Promise.resolve({}) }),
    )

    await expect(uploadMetadata(metadataInput({ sign }))).rejects.toThrow('Session expired')
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
        .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
        .mockResolvedValueOnce(okJson({ cid: 'QmMeta' })),
    )
    await expect(uploadMetadata(metadataInput({ sign }))).resolves.toBe('ipfs://QmMeta')
    expect(signCalls).toBe(2)
  })
})

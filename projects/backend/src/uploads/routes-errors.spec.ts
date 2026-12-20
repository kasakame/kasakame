import { afterEach, describe, expect, it, vi } from 'vitest'
import { coverBytes, keypair, resetUploadState, sessionCookie, testApp } from '../test-fixtures.ts'
import type * as Abuse from './abuse.ts'
import { recordUpload } from './abuse.ts'
import { pinImage, pinJson, unpinCid } from './pinata.ts'

vi.mock('./pinata.ts', () => ({
  pinImage: vi.fn<() => Promise<string>>().mockRejectedValue(new Error('unexpected image failure')),
  pinJson: vi.fn<() => Promise<string>>().mockRejectedValue(new Error('unexpected metadata failure')),
  unpinCid: vi.fn<() => Promise<'unpinned'>>().mockResolvedValue('unpinned'),
  safeFilename: (raw: unknown) => (typeof raw === 'string' && raw !== '' ? raw : 'upload'),
}))
vi.mock('./abuse.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof Abuse>()
  return { ...actual, recordUpload: vi.fn<() => Promise<void>>().mockRejectedValue(new Error('upload record failed')) }
})

const PNG_BYTES = await coverBytes()

describe('upload unexpected failures', () => {
  afterEach(async () => {
    await resetUploadState()
  })

  it('returns 500 when image pinning throws an unexpected error', async () => {
    const app = testApp()
    const auth = await sessionCookie(app)

    const response = await app.inject({
      method: 'POST',
      url: '/uploads',
      headers: { cookie: auth, 'content-type': 'image/png' },
      payload: PNG_BYTES,
    })

    expect(response.statusCode).toBe(500)
    expect(response.json()).toStrictEqual({ error: 'internal server error' })
  })

  it('returns 500 when metadata pinning throws an unexpected error', async () => {
    const app = testApp()
    const auth = await sessionCookie(app)

    const response = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers: { cookie: auth },
      payload: { name: 'Kyogre', description: 'a story' },
    })

    expect(response.statusCode).toBe(500)
    expect(response.json()).toStrictEqual({ error: 'internal server error' })
  })

  it('unpins the CID and returns 500 when image attribution fails', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const auth = await sessionCookie(app, address, sk)
    vi.clearAllMocks()
    vi.mocked(pinImage).mockResolvedValueOnce('QmTestCid')

    const response = await app.inject({
      method: 'POST',
      url: '/uploads',
      headers: { cookie: auth, 'content-type': 'image/png' },
      payload: PNG_BYTES,
    })

    expect(response.statusCode).toBe(500)
    expect(vi.mocked(recordUpload)).toHaveBeenCalledWith(address, 'QmTestCid', 'image', expect.any(Number), expect.anything())
    expect(vi.mocked(unpinCid)).toHaveBeenCalledWith('QmTestCid', { jwt: 'test-jwt', apiUrl: 'https://api.pinata.cloud' })
  })

  it('unpins the CID and returns 500 when metadata attribution fails', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const auth = await sessionCookie(app, address, sk)
    vi.clearAllMocks()
    vi.mocked(pinJson).mockResolvedValueOnce('QmMeta')

    const response = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers: { cookie: auth },
      payload: { name: 'Kyogre', description: 'a story' },
    })

    expect(response.statusCode).toBe(500)
    expect(vi.mocked(recordUpload)).toHaveBeenCalledWith(address, 'QmMeta', 'metadata', expect.any(Number), expect.anything())
    expect(vi.mocked(unpinCid)).toHaveBeenCalledWith('QmMeta', { jwt: 'test-jwt', apiUrl: 'https://api.pinata.cloud' })
  })

  it('returns 500 when cleanup unpin also fails', async () => {
    const app = testApp()
    const auth = await sessionCookie(app)
    vi.clearAllMocks()
    vi.mocked(pinImage).mockResolvedValueOnce('QmTestCid')
    vi.mocked(unpinCid).mockRejectedValueOnce(new Error('pinata down'))

    const response = await app.inject({
      method: 'POST',
      url: '/uploads',
      headers: { cookie: auth, 'content-type': 'image/png' },
      payload: PNG_BYTES,
    })

    expect(response.statusCode).toBe(500)
    expect(response.json()).toStrictEqual({ error: 'internal server error' })
    expect(vi.mocked(unpinCid)).toHaveBeenCalledWith('QmTestCid', { jwt: 'test-jwt', apiUrl: 'https://api.pinata.cloud' })
  })
})

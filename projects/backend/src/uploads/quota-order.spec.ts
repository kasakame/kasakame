import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildApp } from '../app.ts'
import { keypair, resetUploadState, token } from '../test-fixtures.ts'
import { DAILY_UPLOAD_BYTES, reserveUpload } from './quota.ts'

vi.mock('./cover.ts', () => ({
  coverFilename: (name: string) => name,
  processCover: vi
    .fn<() => Promise<{ ok: true; image: { bytes: Uint8Array; contentType: 'image/webp' } }>>()
    .mockResolvedValue({ ok: true, image: { bytes: new Uint8Array(1_000), contentType: 'image/webp' } }),
}))

describe('upload quota ordering', () => {
  afterEach(async () => {
    vi.unstubAllGlobals()
    await resetUploadState()
  })

  it('rejects when the encoded cover exceeds the remaining budget', async () => {
    const app = buildApp()
    const { address, sk } = keypair()
    const auth = await token(app, address, sk)
    await reserveUpload(address, DAILY_UPLOAD_BYTES - 500)

    const response = await app.inject({
      method: 'POST',
      url: '/uploads',
      headers: { authorization: `Bearer ${auth}`, 'content-type': 'image/png' },
      payload: Buffer.alloc(100),
    })

    expect(response.statusCode).toBe(429)
  })
})

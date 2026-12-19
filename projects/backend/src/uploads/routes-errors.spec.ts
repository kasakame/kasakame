import { afterEach, describe, expect, it, vi } from 'vitest'
import { coverBytes, resetUploadState, testApp, token } from '../test-fixtures.ts'

vi.mock('./pinata.ts', () => ({
  PinningError: class PinningError extends Error {},
  pinImage: vi.fn<() => Promise<string>>().mockRejectedValue(new Error('unexpected image failure')),
  pinJson: vi.fn<() => Promise<string>>().mockRejectedValue(new Error('unexpected metadata failure')),
  safeFilename: (raw: unknown) => (typeof raw === 'string' && raw !== '' ? raw : 'upload'),
}))

const PNG_BYTES = await coverBytes()

describe('upload unexpected pin failures', () => {
  afterEach(async () => {
    await resetUploadState()
  })

  it('returns 500 when image pinning throws an unexpected error', async () => {
    const app = testApp()
    const auth = await token(app)

    const response = await app.inject({
      method: 'POST',
      url: '/uploads',
      headers: { authorization: `Bearer ${auth}`, 'content-type': 'image/png' },
      payload: PNG_BYTES,
    })

    expect(response.statusCode).toBe(500)
    expect(response.json()).toStrictEqual({ error: 'upload failed' })
  })

  it('returns 500 when metadata pinning throws an unexpected error', async () => {
    const app = testApp()
    const auth = await token(app)

    const response = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers: { authorization: `Bearer ${auth}` },
      payload: { name: 'Kyogre', description: 'a story' },
    })

    expect(response.statusCode).toBe(500)
    expect(response.json()).toStrictEqual({ error: 'upload failed' })
  })
})

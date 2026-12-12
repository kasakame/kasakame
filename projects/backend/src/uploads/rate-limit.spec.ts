import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildApp } from '../app.ts'
import { pool } from '../db.ts'
import { coverBytes, token } from '../test-fixtures.ts'

const PNG_BYTES = await coverBytes()
const COVER = 'ipfs://QmYwAPJzv9CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'

function pinOk(): void {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({ IpfsHash: 'QmTestCid' }) }))
}

function imageHeaders(auth: string): { authorization: string; 'content-type': string } {
  return { authorization: `Bearer ${auth}`, 'content-type': 'image/png' }
}

describe('upload rate limit', () => {
  afterEach(async () => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    await pool().query('DELETE FROM auth_nonces')
    await pool().query('DELETE FROM upload_quotas')
  })

  it('limits one address to ten uploads per minute', async () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    pinOk()
    const app = buildApp()
    const headers = imageHeaders(await token(app))

    for (let index = 0; index < 10; index++) {
      expect((await app.inject({ method: 'POST', url: '/uploads', headers, payload: PNG_BYTES })).statusCode).toBe(200)
    }
    const limited = await app.inject({ method: 'POST', url: '/uploads', headers, payload: PNG_BYTES })

    expect(limited.statusCode).toBe(429)
    expect(limited.json()).toStrictEqual({
      statusCode: 429,
      error: 'Too Many Requests',
      message: 'Too many uploads. Wait a minute and try again.',
    })
  })

  it('shares one budget across both upload endpoints', async () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    pinOk()
    const app = buildApp()
    const auth = await token(app)
    const headers = { authorization: `Bearer ${auth}` }

    for (let index = 0; index < 5; index++) {
      expect((await app.inject({ method: 'POST', url: '/uploads', headers: imageHeaders(auth), payload: PNG_BYTES })).statusCode).toBe(200)
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/uploads/metadata',
            headers,
            payload: { name: 'Kyogre', image: COVER },
          })
        ).statusCode,
      ).toBe(200)
    }
    const limited = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers,
      payload: { name: 'Kyogre', image: COVER },
    })

    expect(limited.statusCode).toBe(429)
  })

  it('keeps separate budgets per address', async () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    pinOk()
    const app = buildApp()
    const first = imageHeaders(await token(app))

    for (let index = 0; index < 10; index++) {
      expect((await app.inject({ method: 'POST', url: '/uploads', headers: first, payload: PNG_BYTES })).statusCode).toBe(200)
    }
    expect((await app.inject({ method: 'POST', url: '/uploads', headers: first, payload: PNG_BYTES })).statusCode).toBe(429)

    const second = imageHeaders(await token(app))
    expect((await app.inject({ method: 'POST', url: '/uploads', headers: second, payload: PNG_BYTES })).statusCode).toBe(200)
  })
})

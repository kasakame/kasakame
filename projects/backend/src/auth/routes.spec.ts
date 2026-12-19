import { afterEach, describe, expect, it, vi } from 'vitest'
import { arc60Sign, keypair, loginPaymentBlob, siwaData, testApp, testPool, token } from '../test-fixtures.ts'

describe('auth routes', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('rate-limits challenge creation', async () => {
    const app = testApp()
    const { address } = keypair()

    for (let index = 0; index < 30; index++) {
      const allowed = await app.inject({ method: 'POST', url: '/auth/challenge', payload: { address } })
      expect(allowed.statusCode).toBe(200)
    }

    const blocked = await app.inject({ method: 'POST', url: '/auth/challenge', payload: { address } })
    expect(blocked.statusCode).toBe(429)
    expect(blocked.headers['retry-after']).toMatch(/^\d+$/u)
    expect(blocked.headers['x-ratelimit-limit']).toBe('30')
    expect(blocked.json<{ error: string }>().error).toContain('Rate limit exceeded')
  })

  it('shares the IPv6 /64 bucket for challenge creation', async () => {
    const app = testApp()
    const { address } = keypair()

    for (let index = 0; index < 30; index++) {
      expect(
        (await app.inject({ method: 'POST', url: '/auth/challenge', payload: { address }, remoteAddress: '2001:db8:1:2::1' })).statusCode,
      ).toBe(200)
    }

    const sameSubnet = await app.inject({
      method: 'POST',
      url: '/auth/challenge',
      payload: { address },
      remoteAddress: '2001:db8:1:2:9:9:9:9',
    })
    expect(sameSubnet.statusCode).toBe(429)
  })

  it('resets the challenge limit after the window', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const app = testApp()
      const { address } = keypair()
      for (let index = 0; index < 30; index++) {
        await app.inject({ method: 'POST', url: '/auth/challenge', payload: { address } })
      }
      expect((await app.inject({ method: 'POST', url: '/auth/challenge', payload: { address } })).statusCode).toBe(429)

      vi.setSystemTime(Date.now() + 30_000)
      const otherClient = await app.inject({
        method: 'POST',
        url: '/auth/challenge',
        payload: { address },
        remoteAddress: '203.0.113.2',
      })
      expect(otherClient.statusCode).toBe(200)

      vi.setSystemTime(Date.now() + 31_000)

      const allowed = await app.inject({ method: 'POST', url: '/auth/challenge', payload: { address } })
      expect(allowed.statusCode).toBe(200)
    } finally {
      vi.useRealTimers()
    }
  })

  it('rate-limits verification across both proof routes', async () => {
    const app = testApp()
    const payload = {
      address: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY5HFKQ',
      data: '{}',
      authenticatorData: 'e30=',
      signature: 'e30=',
    }

    for (let index = 0; index < 30; index++) {
      expect((await app.inject({ method: 'POST', url: '/auth/verify', payload })).statusCode).toBe(400)
    }
    expect((await app.inject({ method: 'POST', url: '/auth/verify', payload })).statusCode).toBe(429)

    const transaction = { address: payload.address, signedTxn: 'e30=' }
    for (let index = 0; index < 30; index++) {
      expect((await app.inject({ method: 'POST', url: '/auth/verify-txn', payload: transaction })).statusCode).toBe(400)
    }
    expect((await app.inject({ method: 'POST', url: '/auth/verify-txn', payload: transaction })).statusCode).toBe(429)
  })

  it('answers the health probe', async () => {
    const app = testApp()
    const health = await app.inject({ method: 'GET', url: '/health' })
    expect(health.statusCode).toBe(200)
    expect(health.json()).toStrictEqual({ status: 'ok' })
  })

  it('rejects malformed challenge requests', async () => {
    const app = testApp()

    const noAddress = await app.inject({ method: 'POST', url: '/auth/challenge', payload: {} })
    expect(noAddress.statusCode).toBe(400)
    const badAddress = await app.inject({ method: 'POST', url: '/auth/challenge', payload: { address: 'not-an-address' } })
    expect(badAddress.statusCode).toBe(400)
    const noFields = await app.inject({ method: 'POST', url: '/auth/verify', payload: {} })
    expect(noFields.statusCode).toBe(400)
    const badVerifyAddress = await app.inject({
      method: 'POST',
      url: '/auth/verify',
      payload: { address: 'not-an-address', data: '{}', authenticatorData: 'e30=', signature: 'e30=' },
    })
    expect(badVerifyAddress.statusCode).toBe(400)
    const garbage = await app.inject({
      method: 'POST',
      url: '/auth/verify',
      payload: {
        address: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY5HFKQ',
        data: 'garbage',
        authenticatorData: 'e30=',
        signature: 'e30=',
      },
    })
    expect(garbage.statusCode).toBe(400)
    const noNonce = await app.inject({
      method: 'POST',
      url: '/auth/verify',
      payload: {
        address: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY5HFKQ',
        data: '{}',
        authenticatorData: 'e30=',
        signature: 'e30=',
      },
    })
    expect(noNonce.statusCode).toBe(400)
    const primitive = await app.inject({
      method: 'POST',
      url: '/auth/verify',
      payload: {
        address: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY5HFKQ',
        data: '"oops"',
        authenticatorData: 'e30=',
        signature: 'e30=',
      },
    })
    expect(primitive.statusCode).toBe(400)
  })

  it('rejects missing and null bodies on every auth route', async () => {
    const app = testApp()

    for (const url of ['/auth/challenge', '/auth/verify', '/auth/verify-txn']) {
      const missing = await app.inject({ method: 'POST', url })
      const nullBody = await app.inject({
        method: 'POST',
        url,
        headers: { 'content-type': 'application/json' },
        payload: 'null',
      })
      expect(missing.statusCode).toBe(400)
      expect(nullBody.statusCode).toBe(400)
    }
  })

  it('rejects malformed verify-txn requests', async () => {
    const app = testApp()
    const { address } = keypair()

    const noFields = await app.inject({ method: 'POST', url: '/auth/verify-txn', payload: {} })
    expect(noFields.statusCode).toBe(400)
    const noTxn = await app.inject({ method: 'POST', url: '/auth/verify-txn', payload: { address } })
    expect(noTxn.statusCode).toBe(400)
    const garbage = await app.inject({
      method: 'POST',
      url: '/auth/verify-txn',
      payload: {
        address,
        signedTxn: '!!!not-base64!!!',
      },
    })
    expect(garbage.statusCode).toBe(400)
  })

  it('rejects malformed verify-txn addresses before decoding or database work', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const signedTxn = loginPaymentBlob('00'.repeat(16), address, sk)
    const query = vi.spyOn(testPool(), 'query')

    const response = await app.inject({
      method: 'POST',
      url: '/auth/verify-txn',
      payload: { address: 'not-an-address', signedTxn },
    })

    expect(response.statusCode).toBe(400)
    expect(response.json<{ error: string }>().error).toContain('address')
    expect(query).not.toHaveBeenCalled()
  })

  it('caps auth JSON request bodies', async () => {
    const app = testApp()
    const { address } = keypair()

    for (const [url, padding] of [
      ['/auth/challenge', 'x'.repeat(1_100)],
      ['/auth/verify', 'x'.repeat(8_300)],
      ['/auth/verify-txn', 'x'.repeat(8_300)],
    ] as const) {
      const response = await app.inject({
        method: 'POST',
        url,
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({ address, padding }),
      })
      expect(response.statusCode).toBe(413)
      expect(response.json<{ error: string }>().error).toBeTypeOf('string')
    }
  })

  it('logs validation failure reasons while keeping generic 400 bodies', async () => {
    const app = testApp()
    const info = vi.spyOn(app.log, 'info')
    const { address, sk } = keypair()

    const data = siwaData('00'.repeat(16), address)
    const signed = arc60Sign(data, sk)
    const verify = await app.inject({ method: 'POST', url: '/auth/verify', payload: { address, data, ...signed } })
    expect(verify.statusCode).toBe(400)
    expect(verify.json()).toStrictEqual({ error: 'challenge verification failed' })
    expect(info).toHaveBeenCalledWith({ reason: 'invalid or expired challenge' }, 'challenge verification failed')

    info.mockClear()
    const signedTxn = loginPaymentBlob('00'.repeat(16), address, sk)
    const verifyTxn = await app.inject({ method: 'POST', url: '/auth/verify-txn', payload: { address, signedTxn } })
    expect(verifyTxn.statusCode).toBe(400)
    expect(verifyTxn.json()).toStrictEqual({ error: 'challenge verification failed' })
    expect(info).toHaveBeenCalledWith({ reason: 'invalid or expired challenge' }, 'challenge verification failed')
  })

  it('rate-limits /me per wallet', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const headers = { authorization: `Bearer ${await token(app, address, sk)}` }

    for (let index = 0; index < 30; index++) {
      expect((await app.inject({ method: 'GET', url: '/me', headers })).statusCode).toBe(200)
    }
    const limited = await app.inject({ method: 'GET', url: '/me', headers })
    expect(limited.statusCode).toBe(429)
    expect(limited.json()).toStrictEqual({ error: 'Too many requests. Wait a minute and try again.' })
    expect(limited.headers['retry-after']).toMatch(/^\d+$/u)

    const other = keypair()
    const otherHeaders = { authorization: `Bearer ${await token(app, other.address, other.sk)}` }
    expect((await app.inject({ method: 'GET', url: '/me', headers: otherHeaders })).statusCode).toBe(200)
  })

  it('rate-limits /me per IP across wallets', async () => {
    const app = testApp()
    for (const wallet of [keypair(), keypair()]) {
      const headers = { authorization: `Bearer ${await token(app, wallet.address, wallet.sk)}` }
      for (let index = 0; index < 30; index++) {
        expect((await app.inject({ method: 'GET', url: '/me', headers })).statusCode).toBe(200)
      }
    }

    const third = keypair()
    const headers = { authorization: `Bearer ${await token(app, third.address, third.sk)}` }
    const limited = await app.inject({ method: 'GET', url: '/me', headers })
    expect(limited.statusCode).toBe(429)
    expect(limited.json()).toStrictEqual({ error: 'Too many requests. Wait a minute and try again.' })
    expect(limited.headers['x-ratelimit-limit']).toBe('60')
    expect(limited.headers['retry-after']).toMatch(/^\d+$/u)
  })

  it('returns 500 when nonce consumption fails', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const challenge = await app.inject({ method: 'POST', url: '/auth/challenge', payload: { address } })
    const { nonce } = challenge.json<{ nonce: string }>()
    const data = siwaData(nonce, address)
    const { authenticatorData, signature } = arc60Sign(data, sk)
    const failure = vi.spyOn(testPool(), 'query').mockRejectedValueOnce(new Error('database down'))

    const response = await app.inject({
      method: 'POST',
      url: '/auth/verify',
      payload: { address, data, authenticatorData, signature },
    })
    failure.mockRestore()

    expect(response.statusCode).toBe(500)
  })

  it('returns 500 when the login nonce lookup fails', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const challenge = await app.inject({ method: 'POST', url: '/auth/challenge', payload: { address } })
    const { nonce } = challenge.json<{ nonce: string }>()
    const failure = vi.spyOn(testPool(), 'query').mockRejectedValueOnce(new Error('database down'))

    const response = await app.inject({
      method: 'POST',
      url: '/auth/verify-txn',
      payload: { address, signedTxn: loginPaymentBlob(nonce, address, sk) },
    })
    failure.mockRestore()

    expect(response.statusCode).toBe(500)
  })
})

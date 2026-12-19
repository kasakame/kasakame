import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildApp } from '../app.ts'
import { pool } from '../db.ts'
import { arc60Sign, keypair, siwaData } from '../test-fixtures.ts'
import { createChallenge } from './challenge.ts'

describe('wallet-signature auth', () => {
  afterEach(async () => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    await pool().query('DELETE FROM auth_nonces')
  })

  it('issues a token for a correctly signed challenge', async () => {
    const app = buildApp()
    const { address, sk } = keypair()

    const challenge = await app.inject({ method: 'POST', url: '/auth/challenge', payload: { address } })
    expect(challenge.statusCode).toBe(200)
    const { nonce } = challenge.json<{ nonce: string }>()
    const data = siwaData(nonce, address)
    const { authenticatorData, signature } = arc60Sign(data, sk)

    const verified = await app.inject({ method: 'POST', url: '/auth/verify', payload: { address, data, authenticatorData, signature } })
    expect(verified.statusCode).toBe(200)
    const { token } = verified.json<{ token: string }>()
    expect(typeof token).toBe('string')

    const me = await app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${token}` } })
    expect(me.statusCode).toBe(200)
    expect(me.json()).toStrictEqual({ address })
  })

  it('rejects a challenge signed by another key', async () => {
    const app = buildApp()
    const victim = keypair()
    const attacker = keypair()

    const challenge = await createChallenge(victim.address)
    const data = siwaData(challenge.nonce, victim.address)
    const { authenticatorData, signature } = arc60Sign(data, attacker.sk)
    const verified = await app.inject({
      method: 'POST',
      url: '/auth/verify',
      payload: { address: victim.address, data, authenticatorData, signature },
    })
    expect(verified.statusCode).toBe(400)
  })

  it('rejects signatures bound to another domain', async () => {
    const app = buildApp()
    const { address, sk } = keypair()
    const challenge = await createChallenge(address)
    const data = siwaData(challenge.nonce, address)
    const { authenticatorData, signature } = arc60Sign(data, sk, 'evil.example')
    const verified = await app.inject({
      method: 'POST',
      url: '/auth/verify',
      payload: { address, data, authenticatorData, signature },
    })
    expect(verified.statusCode).toBe(400)
  })

  it('rejects short authenticator data', async () => {
    const app = buildApp()
    const { address, sk } = keypair()
    const challenge = await createChallenge(address)
    const data = siwaData(challenge.nonce, address)
    const { signature } = arc60Sign(data, sk)
    const verified = await app.inject({
      method: 'POST',
      url: '/auth/verify',
      payload: { address, data, authenticatorData: 'e30=', signature },
    })
    expect(verified.statusCode).toBe(400)
  })

  it('rejects tampered SIWA data', async () => {
    const app = buildApp()
    const { address, sk } = keypair()
    const challenge = await createChallenge(address)
    const data = siwaData(challenge.nonce, address).replace('test sign-in', 'test sign-ix')
    const { authenticatorData, signature } = arc60Sign(siwaData(challenge.nonce, address), sk)
    const verified = await app.inject({
      method: 'POST',
      url: '/auth/verify',
      payload: { address, data, authenticatorData, signature },
    })
    expect(verified.statusCode).toBe(400)
  })

  it('rejects SIWA requests bound to another domain', async () => {
    const app = buildApp()
    const { address, sk } = keypair()
    const challenge = await createChallenge(address)
    const data = siwaData(challenge.nonce, address, 'evil.example')
    const { authenticatorData, signature } = arc60Sign(data, sk, 'evil.example')
    const verified = await app.inject({
      method: 'POST',
      url: '/auth/verify',
      payload: { address, data, authenticatorData, signature },
    })
    expect(verified.statusCode).toBe(400)
  })

  it('rejects replaying a consumed challenge', async () => {
    const app = buildApp()
    const { address, sk } = keypair()
    const challenge = await createChallenge(address)
    const data = siwaData(challenge.nonce, address)
    const { authenticatorData, signature } = arc60Sign(data, sk)

    const first = await app.inject({
      method: 'POST',
      url: '/auth/verify',
      payload: { address, data, authenticatorData, signature },
    })
    expect(first.statusCode).toBe(200)
    const second = await app.inject({
      method: 'POST',
      url: '/auth/verify',
      payload: { address, data, authenticatorData, signature },
    })
    expect(second.statusCode).toBe(400)
  })

  it('consumes a challenge once under concurrent replay', async () => {
    const app = buildApp()
    const { address, sk } = keypair()
    const challenge = await createChallenge(address)
    const data = siwaData(challenge.nonce, address)
    const { authenticatorData, signature } = arc60Sign(data, sk)
    const payload = { address, data, authenticatorData, signature }

    const verified = await Promise.all([
      app.inject({ method: 'POST', url: '/auth/verify', payload }),
      app.inject({ method: 'POST', url: '/auth/verify', payload }),
    ])

    expect(verified.map((response) => response.statusCode).sort((a, b) => a - b)).toStrictEqual([200, 400])
  })

  it('rejects an unknown challenge nonce', async () => {
    const app = buildApp()
    const { address, sk } = keypair()
    const data = siwaData('00'.repeat(16), address)
    const { authenticatorData, signature } = arc60Sign(data, sk)

    const verified = await app.inject({
      method: 'POST',
      url: '/auth/verify',
      payload: { address, data, authenticatorData, signature },
    })

    expect(verified.statusCode).toBe(400)
  })

  it('rejects non-hex and control-character nonces before querying Postgres', async () => {
    const app = buildApp()
    const { address, sk } = keypair()
    const query = vi.spyOn(pool(), 'query')

    for (const nonce of ['not-hex', `${'00'.repeat(15)}0\u0000`]) {
      const data = siwaData(nonce, address)
      const { authenticatorData, signature } = arc60Sign(data, sk)
      const verified = await app.inject({
        method: 'POST',
        url: '/auth/verify',
        payload: { address, data, authenticatorData, signature },
      })
      expect(verified.statusCode).toBe(400)
      expect(verified.json()).toStrictEqual({ error: 'challenge verification failed' })
    }
    expect(query).not.toHaveBeenCalled()
  })

  it('rejects an expired challenge', async () => {
    const app = buildApp()
    const { address, sk } = keypair()
    const challenge = await createChallenge(address)
    await pool().query("UPDATE auth_nonces SET expires_at = now() - interval '1 second' WHERE nonce = $1", [challenge.nonce])
    const data = siwaData(challenge.nonce, address)
    const { authenticatorData, signature } = arc60Sign(data, sk)

    const verified = await app.inject({
      method: 'POST',
      url: '/auth/verify',
      payload: { address, data, authenticatorData, signature },
    })

    expect(verified.statusCode).toBe(400)
  })

  it('fails verification without SESSION_SECRET', async () => {
    const app = buildApp()
    const { address, sk } = keypair()
    const challenge = await createChallenge(address)
    const data = siwaData(challenge.nonce, address)
    const { authenticatorData, signature } = arc60Sign(data, sk)
    vi.stubEnv('SESSION_SECRET', '')
    try {
      const verified = await app.inject({
        method: 'POST',
        url: '/auth/verify',
        payload: { address, data, authenticatorData, signature },
      })
      expect(verified.statusCode).toBe(500)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('fails without domain config', async () => {
    const app = buildApp()
    const { address, sk } = keypair()
    const challenge = await createChallenge(address)
    const data = siwaData(challenge.nonce, address)
    const { authenticatorData, signature } = arc60Sign(data, sk)
    vi.stubEnv('APP_DOMAIN', undefined)
    vi.stubEnv('APP_URI', undefined)

    const verified = await app.inject({
      method: 'POST',
      url: '/auth/verify',
      payload: { address, data, authenticatorData, signature },
    })

    expect(verified.statusCode).toBe(500)
  })

  it('fails without the URI config', async () => {
    const app = buildApp()
    const { address, sk } = keypair()
    const challenge = await createChallenge(address)
    const data = siwaData(challenge.nonce, address)
    const { authenticatorData, signature } = arc60Sign(data, sk)
    vi.stubEnv('APP_URI', undefined)

    const verified = await app.inject({
      method: 'POST',
      url: '/auth/verify',
      payload: { address, data, authenticatorData, signature },
    })

    expect(verified.statusCode).toBe(500)
  })
})

import algosdk from 'algosdk'
import assert from 'node:assert/strict'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isRecord } from '../record.ts'
import { bytesToBase64, keypair, loginPaymentBlob, testApp, testPool } from '../test-fixtures.ts'
import { createChallenge } from './challenge.ts'

describe('transaction-signature auth', () => {
  afterEach(async () => {
    vi.restoreAllMocks()
    await testPool().query('DELETE FROM auth_nonces')
  })

  it('sets a session cookie for a correctly signed login payment', async () => {
    const app = testApp()
    const { address, sk } = keypair()

    const { nonce } = await createChallenge(address, testPool())
    const signedTxn = loginPaymentBlob(nonce, address, sk)

    const verified = await app.inject({ method: 'POST', url: '/auth/verify-txn', payload: { address, signedTxn } })
    expect(verified.statusCode).toBe(200)
    expect(verified.json()).toStrictEqual({ address })
    const rawSetCookie = verified.headers['set-cookie']
    const setCookie = Array.isArray(rawSetCookie) ? rawSetCookie[0] : rawSetCookie
    expect(setCookie).toContain('HttpOnly')

    const me = await app.inject({ method: 'GET', url: '/me', headers: { cookie: setCookie?.split(';')[0] } })
    expect(me.statusCode).toBe(200)
    expect(me.json()).toStrictEqual({ address })
  })

  it('rejects reusing a signed payment', async () => {
    const app = testApp()
    const { address, sk } = keypair()

    const { nonce } = await createChallenge(address, testPool())
    const signedTxn = loginPaymentBlob(nonce, address, sk)

    const first = await app.inject({ method: 'POST', url: '/auth/verify-txn', payload: { address, signedTxn } })
    expect(first.statusCode).toBe(200)
    const second = await app.inject({ method: 'POST', url: '/auth/verify-txn', payload: { address, signedTxn } })
    expect(second.statusCode).toBe(400)
  })

  it('consumes a signed payment once under concurrent replay', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const { nonce } = await createChallenge(address, testPool())
    const signedTxn = loginPaymentBlob(nonce, address, sk)
    const payload = { address, signedTxn }

    const verified = await Promise.all([
      app.inject({ method: 'POST', url: '/auth/verify-txn', payload }),
      app.inject({ method: 'POST', url: '/auth/verify-txn', payload }),
    ])

    expect(verified.map((response) => response.statusCode).sort((a, b) => a - b)).toStrictEqual([200, 400])
  })

  it('rejects an expired signed payment challenge', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const { nonce } = await createChallenge(address, testPool())
    await testPool().query("UPDATE auth_nonces SET expires_at = now() - interval '1 second' WHERE nonce = $1", [nonce])
    const signedTxn = loginPaymentBlob(nonce, address, sk)

    const verified = await app.inject({ method: 'POST', url: '/auth/verify-txn', payload: { address, signedTxn } })

    expect(verified.statusCode).toBe(400)
  })

  it('rejects a payment from another key', async () => {
    const app = testApp()
    const victim = keypair()
    const attacker = keypair()

    const { nonce } = await createChallenge(victim.address, testPool())
    const signedTxn = loginPaymentBlob(nonce, attacker.address, attacker.sk)

    const verified = await app.inject({
      method: 'POST',
      url: '/auth/verify-txn',
      payload: { address: victim.address, signedTxn },
    })
    expect(verified.statusCode).toBe(400)
  })

  it('rejects a payment signed with another key as auth-addr', async () => {
    const app = testApp()
    const victim = keypair()
    const attacker = keypair()

    const { nonce } = await createChallenge(victim.address, testPool())
    const signedTxn = loginPaymentBlob(nonce, victim.address, attacker.sk)

    const verified = await app.inject({
      method: 'POST',
      url: '/auth/verify-txn',
      payload: { address: victim.address, signedTxn },
    })
    expect(verified.statusCode).toBe(400)
  })

  it('rejects a tampered signature', async () => {
    const app = testApp()
    const { address, sk } = keypair()

    const { nonce } = await createChallenge(address, testPool())
    const decoded: unknown = algosdk.msgpackRawDecode(Buffer.from(loginPaymentBlob(nonce, address, sk), 'base64'))
    assert(isRecord(decoded))
    const sigValue = decoded['sig']
    assert(sigValue instanceof Uint8Array)
    const sig = Uint8Array.from(sigValue)
    const [first] = sig
    assert(first !== undefined)
    sig[0] = first ^ 1
    decoded['sig'] = sig
    const signedTxn = bytesToBase64(algosdk.msgpackRawEncode(decoded))
    const query = vi.spyOn(testPool(), 'query')

    const verified = await app.inject({
      method: 'POST',
      url: '/auth/verify-txn',
      payload: { address, signedTxn },
    })
    expect(verified.statusCode).toBe(400)
    expect(query).not.toHaveBeenCalled()
  })

  it('rejects a nonzero payment', async () => {
    const app = testApp()
    const { address, sk } = keypair()

    const { nonce } = await createChallenge(address, testPool())
    const signedTxn = loginPaymentBlob(nonce, address, sk, { amount: BigInt(1000) })

    const verified = await app.inject({ method: 'POST', url: '/auth/verify-txn', payload: { address, signedTxn } })
    expect(verified.statusCode).toBe(400)
  })

  it('rejects a payment to another address', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const other = keypair()

    const { nonce } = await createChallenge(address, testPool())
    const signedTxn = loginPaymentBlob(nonce, address, sk, { receiver: other.address })

    const verified = await app.inject({ method: 'POST', url: '/auth/verify-txn', payload: { address, signedTxn } })
    expect(verified.statusCode).toBe(400)
  })

  it('rejects a close-out payment', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const other = keypair()

    const { nonce } = await createChallenge(address, testPool())
    const signedTxn = loginPaymentBlob(nonce, address, sk, { closeTo: other.address })

    const verified = await app.inject({ method: 'POST', url: '/auth/verify-txn', payload: { address, signedTxn } })
    expect(verified.statusCode).toBe(400)
  })

  it('rejects a rekey payment', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const other = keypair()

    const { nonce } = await createChallenge(address, testPool())
    const signedTxn = loginPaymentBlob(nonce, address, sk, { rekeyTo: other.address })

    const verified = await app.inject({ method: 'POST', url: '/auth/verify-txn', payload: { address, signedTxn } })
    expect(verified.statusCode).toBe(400)
  })

  it('rejects a broadcastable payment', async () => {
    const app = testApp()
    const { address, sk } = keypair()

    const { nonce } = await createChallenge(address, testPool())
    const signedTxn = loginPaymentBlob(nonce, address, sk, { fee: BigInt(1000), firstValid: BigInt(100), lastValid: BigInt(200) })

    const verified = await app.inject({ method: 'POST', url: '/auth/verify-txn', payload: { address, signedTxn } })
    expect(verified.statusCode).toBe(400)
  })

  it('accepts a capped fee when the rounds are expired', async () => {
    const app = testApp()
    const { address, sk } = keypair()

    const { nonce } = await createChallenge(address, testPool())
    const signedTxn = loginPaymentBlob(nonce, address, sk, { fee: BigInt(1000), firstValid: BigInt(1), lastValid: BigInt(2) })

    const verified = await app.inject({ method: 'POST', url: '/auth/verify-txn', payload: { address, signedTxn } })
    expect(verified.statusCode).toBe(200)
  })

  it('rejects a fee above the login cap even with expired rounds', async () => {
    const app = testApp()
    const { address, sk } = keypair()

    const { nonce } = await createChallenge(address, testPool())
    const signedTxn = loginPaymentBlob(nonce, address, sk, { fee: BigInt(2_001), firstValid: BigInt(1), lastValid: BigInt(2) })

    const verified = await app.inject({ method: 'POST', url: '/auth/verify-txn', payload: { address, signedTxn } })
    expect(verified.statusCode).toBe(400)
  })

  it('rejects a grouped payment', async () => {
    const app = testApp()
    const { address, sk } = keypair()

    const { nonce } = await createChallenge(address, testPool())
    const signedTxn = loginPaymentBlob(nonce, address, sk, { group: true })

    const verified = await app.inject({ method: 'POST', url: '/auth/verify-txn', payload: { address, signedTxn } })
    expect(verified.statusCode).toBe(400)
  })

  it('rejects a leased payment', async () => {
    const app = testApp()
    const { address, sk } = keypair()

    const { nonce } = await createChallenge(address, testPool())
    const signedTxn = loginPaymentBlob(nonce, address, sk, { lease: true })

    const verified = await app.inject({ method: 'POST', url: '/auth/verify-txn', payload: { address, signedTxn } })
    expect(verified.statusCode).toBe(400)
  })

  it('binds the genesis hash when configured', async () => {
    const genesisHash = new Uint8Array(32).fill(7)
    const app = testApp({ genesisHash })
    const { address, sk } = keypair()
    const { nonce } = await createChallenge(address, testPool())

    const matching = loginPaymentBlob(nonce, address, sk, { genesisHash })
    expect((await app.inject({ method: 'POST', url: '/auth/verify-txn', payload: { address, signedTxn: matching } })).statusCode).toBe(200)

    const { nonce: second } = await createChallenge(address, testPool())
    const mismatched = loginPaymentBlob(second, address, sk, { genesisHash: new Uint8Array(32).fill(0xff) })
    expect((await app.inject({ method: 'POST', url: '/auth/verify-txn', payload: { address, signedTxn: mismatched } })).statusCode).toBe(
      400,
    )
  })

  it('rejects a non-payment', async () => {
    const app = testApp()
    const { address, sk } = keypair()

    const { nonce } = await createChallenge(address, testPool())
    const txn = algosdk.makeAssetTransferTxnWithSuggestedParamsFromObject({
      sender: address,
      receiver: address,
      assetIndex: 1,
      amount: BigInt(0),
      note: new TextEncoder().encode(`kasakame login localhost ${nonce}`),
      suggestedParams: {
        fee: BigInt(0),
        minFee: BigInt(1000),
        firstValid: BigInt(1),
        lastValid: BigInt(1001),
        genesisID: 'testnet-v1.0',
        genesisHash: new Uint8Array(32),
      },
    })
    const signedTxn = bytesToBase64(
      // eslint-disable-next-line @typescript-eslint/no-deprecated -- fixture fees are explicit; see the note on `signTransaction` above.
      algosdk.signTransaction(txn, sk).blob,
    )

    const verified = await app.inject({ method: 'POST', url: '/auth/verify-txn', payload: { address, signedTxn } })
    expect(verified.statusCode).toBe(400)
  })

  it('rejects an unsigned transaction', async () => {
    const app = testApp()
    const { address } = keypair()

    const { nonce } = await createChallenge(address, testPool())
    const txn = algosdk.makePaymentTxnWithSuggestedParamsFromObject({
      sender: address,
      receiver: address,
      amount: BigInt(0),
      note: new TextEncoder().encode(`kasakame login localhost ${nonce}`),
      suggestedParams: {
        fee: BigInt(0),
        minFee: BigInt(1000),
        firstValid: BigInt(1),
        lastValid: BigInt(1001),
        genesisID: 'testnet-v1.0',
        genesisHash: new Uint8Array(32),
      },
    })
    const signedTxn = bytesToBase64(algosdk.encodeUnsignedTransaction(txn))

    const verified = await app.inject({ method: 'POST', url: '/auth/verify-txn', payload: { address, signedTxn } })
    expect(verified.statusCode).toBe(400)
  })

  it('rejects a multisig-signed payment', async () => {
    const app = testApp()
    const { address, sk } = keypair()

    const { nonce } = await createChallenge(address, testPool())
    const txn = algosdk.makePaymentTxnWithSuggestedParamsFromObject({
      sender: address,
      receiver: address,
      amount: BigInt(0),
      note: new TextEncoder().encode(`kasakame login localhost ${nonce}`),
      suggestedParams: {
        fee: BigInt(0),
        minFee: BigInt(1000),
        firstValid: BigInt(1),
        lastValid: BigInt(1001),
        genesisID: 'testnet-v1.0',
        genesisHash: new Uint8Array(32),
      },
    })
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- fixture fees are explicit; see the note on `signTransaction` above.
    const signedTxn = bytesToBase64(algosdk.signMultisigTransaction(txn, { version: 1, threshold: 1, addrs: [address] }, sk).blob)

    const verified = await app.inject({ method: 'POST', url: '/auth/verify-txn', payload: { address, signedTxn } })
    expect(verified.statusCode).toBe(400)
  })

  it('rejects a note bound to another nonce', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const wrongNonce = '00'.repeat(16)

    await createChallenge(address, testPool())
    const signedTxn = loginPaymentBlob(wrongNonce, address, sk)

    const verified = await app.inject({ method: 'POST', url: '/auth/verify-txn', payload: { address, signedTxn } })
    expect(verified.statusCode).toBe(400)
  })

  it('rejects non-hex and control-character note nonces without querying Postgres', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const query = vi.spyOn(testPool(), 'query')

    for (const nonce of ['not-hex', `${'00'.repeat(15)}0\u0000`]) {
      const signedTxn = loginPaymentBlob(nonce, address, sk)
      const verified = await app.inject({ method: 'POST', url: '/auth/verify-txn', payload: { address, signedTxn } })
      expect(verified.statusCode).toBe(400)
    }
    expect(query).not.toHaveBeenCalled()
  })

  it('rejects non-canonical or malformed base64 signedTxn before querying Postgres', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const { nonce } = await createChallenge(address, testPool())
    const valid = loginPaymentBlob(nonce, address, sk)
    const query = vi.spyOn(testPool(), 'query')

    for (const signedTxn of ['not!base64', valid.replace(/=+$/u, '').slice(0, -1), ` ${valid}`, 'AB==']) {
      const verified = await app.inject({ method: 'POST', url: '/auth/verify-txn', payload: { address, signedTxn } })
      expect(verified.statusCode).toBe(400)
    }
    expect(query).not.toHaveBeenCalled()
  })

  it('rejects a note bound to another domain without querying Postgres', async () => {
    const app = testApp()
    const { address, sk } = keypair()

    const { nonce } = await createChallenge(address, testPool())
    const signedTxn = loginPaymentBlob(nonce, address, sk, { note: `kasakame login evil.example ${nonce}` })
    const query = vi.spyOn(testPool(), 'query')

    const verified = await app.inject({ method: 'POST', url: '/auth/verify-txn', payload: { address, signedTxn } })
    expect(verified.statusCode).toBe(400)
    expect(query).not.toHaveBeenCalled()
  })
})

import assert from 'node:assert/strict'
import sharp from 'sharp'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { closeTestPool, resetTestDatabase, testPool } from './utils/db.ts'
import type { FakePinata } from './utils/fake-pinata.ts'
import { createFakePinata } from './utils/fake-pinata.ts'
import { apiFetch, keypair, parseJson, postJson, readJsonObject, readStringField, signIn } from './utils/http.ts'
import type { BackendHandle } from './utils/server.ts'
import { runBackendScript, startBackend, testDatabaseUrl } from './utils/server.ts'

const SAMPLE_PNG = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } })
  .png()
  .toBuffer()
const runningBackends: BackendHandle[] = []
const runningFakePinatas: FakePinata[] = []

beforeEach(async () => {
  await resetTestDatabase()
})

afterEach(async () => {
  const backends = runningBackends.splice(0)
  const fakePinatas = runningFakePinatas.splice(0)
  try {
    await Promise.all(backends.map((server) => server.stop()))
  } finally {
    await Promise.all(fakePinatas.map((fake) => fake.close()))
  }
})

afterAll(async () => {
  try {
    await resetTestDatabase()
  } finally {
    await closeTestPool()
  }
})

describe('backend upload and takedown journeys', () => {
  it('uploads a real multipart WebP image and metadata JSON through the fake Pinata server', async () => {
    const fakePinata = await createFakePinata()
    runningFakePinatas.push(fakePinata)
    const backend = await startBackend({ pinataUrl: fakePinata.url })
    runningBackends.push(backend)
    const account = keypair()
    const session = await signIn(backend.baseUrl, account)

    const imageResponse = await apiFetch(backend.baseUrl, '/uploads?filename=cover.png', {
      method: 'POST',
      headers: { cookie: session.cookie, 'content-type': 'image/png' },
      body: SAMPLE_PNG,
    })
    expect(imageResponse.status).toBe(200)
    const imageCid = readStringField(await readJsonObject(imageResponse), 'cid')
    expect(imageCid).toMatch(/^Qm/u)
    expect(fakePinata.requests).toHaveLength(1)
    const [pinImageRequest] = fakePinata.requests
    assert(pinImageRequest !== undefined)
    expect(pinImageRequest.method).toBe('POST')
    expect(pinImageRequest.path).toBe('/pinning/pinFileToIPFS')
    expect(pinImageRequest.authorization).toBe('Bearer test-jwt')
    expect(pinImageRequest.contentType).toMatch(/^multipart\/form-data; boundary=/u)

    const form = await new Response(Uint8Array.from(pinImageRequest.body), {
      headers: { 'content-type': pinImageRequest.contentType },
    }).formData()
    const uploadedFile = form.get('file')
    assert(uploadedFile instanceof File)
    expect(uploadedFile.name).toBe('cover.webp')
    expect(uploadedFile.type).toBe('image/webp')
    const imageMetadata = await sharp(Buffer.from(await uploadedFile.arrayBuffer())).metadata()
    expect(imageMetadata.format).toBe('webp')
    expect(imageMetadata.width).toBe(8)
    expect(imageMetadata.height).toBe(8)
    const rawPinataMetadata = form.get('pinataMetadata')
    assert(typeof rawPinataMetadata === 'string')
    expect(parseJson(rawPinataMetadata)).toStrictEqual({ name: 'cover.webp', keyvalues: { address: account.address } })

    const metadataResponse = await postJson(
      backend.baseUrl,
      '/uploads/metadata',
      { name: 'Kyogre', description: 'A story' },
      { cookie: session.cookie },
    )
    expect(metadataResponse.status).toBe(200)
    const metadataCid = readStringField(await readJsonObject(metadataResponse), 'cid')
    expect(metadataCid).not.toBe(imageCid)
    expect(fakePinata.requests).toHaveLength(2)
    const [, pinJsonRequest] = fakePinata.requests
    assert(pinJsonRequest !== undefined)
    expect(pinJsonRequest.method).toBe('POST')
    expect(pinJsonRequest.path).toBe('/pinning/pinJSONToIPFS')
    expect(pinJsonRequest.authorization).toBe('Bearer test-jwt')
    expect(pinJsonRequest.contentType).toBe('application/json')
    expect(parseJson(pinJsonRequest.body.toString('utf8'))).toStrictEqual({
      pinataContent: { name: 'Kyogre', description: 'A story' },
      pinataMetadata: { name: 'Kyogre', keyvalues: { address: account.address } },
    })

    const { rows } = await testPool().query<{ address: string; kind: string; cid: string }>(
      'SELECT address, kind, cid FROM uploaded_cids ORDER BY kind',
    )
    expect(rows).toStrictEqual([
      { address: account.address, kind: 'image', cid: imageCid },
      { address: account.address, kind: 'metadata', cid: metadataCid },
    ])
  })

  it('maps a Pinata 500 to 502 without recording an upload', async () => {
    const fakePinata = await createFakePinata()
    runningFakePinatas.push(fakePinata)
    fakePinata.mode = 'error'
    const backend = await startBackend({ pinataUrl: fakePinata.url })
    runningBackends.push(backend)
    const session = await signIn(backend.baseUrl, keypair())

    const response = await postJson(
      backend.baseUrl,
      '/uploads/metadata',
      { name: 'Kyogre', description: 'A story' },
      { cookie: session.cookie },
    )

    expect(response.status).toBe(502)
    expect(await response.json()).toStrictEqual({ error: 'pinning failed' })
    expect(fakePinata.requests).toHaveLength(1)
    const { rowCount } = await testPool().query('SELECT 1 FROM uploaded_cids')
    expect(rowCount).toBe(0)
  })

  it('maps a Pinata timeout to 502 after the configured deadline', async () => {
    const fakePinata = await createFakePinata()
    runningFakePinatas.push(fakePinata)
    fakePinata.mode = 'hang'
    const backend = await startBackend({ pinataUrl: fakePinata.url })
    runningBackends.push(backend)
    const session = await signIn(backend.baseUrl, keypair())
    const startedAt = Date.now()

    const response = await apiFetch(backend.baseUrl, '/uploads?filename=slow.png', {
      method: 'POST',
      headers: { cookie: session.cookie, 'content-type': 'image/png' },
      body: SAMPLE_PNG,
    })

    expect(response.status).toBe(502)
    expect(await response.json()).toStrictEqual({ error: 'pinning failed' })
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(29_000)
    expect(fakePinata.requests).toHaveLength(1)
    expect(fakePinata.requests[0]?.contentType).toMatch(/^multipart\/form-data; boundary=/u)
    const { rowCount } = await testPool().query('SELECT 1 FROM uploaded_cids')
    expect(rowCount).toBe(0)
  })

  it('runs abuse:takedown to revoke sessions, block uploads, unpin CIDs, and update moderation reads', async () => {
    const fakePinata = await createFakePinata()
    runningFakePinatas.push(fakePinata)
    const backend = await startBackend({ pinataUrl: fakePinata.url })
    runningBackends.push(backend)
    const account = keypair()
    const session = await signIn(backend.baseUrl, account)

    const imageResponse = await apiFetch(backend.baseUrl, '/uploads?filename=cover.png', {
      method: 'POST',
      headers: { cookie: session.cookie, 'content-type': 'image/png' },
      body: SAMPLE_PNG,
    })
    const imageCid = readStringField(await readJsonObject(imageResponse), 'cid')
    const metadataResponse = await postJson(
      backend.baseUrl,
      '/uploads/metadata',
      { name: 'Kyogre', description: 'A story' },
      { cookie: session.cookie },
    )
    const metadataCid = readStringField(await readJsonObject(metadataResponse), 'cid')
    expect(fakePinata.pinned.size).toBe(2)

    const scriptEnv = {
      DATABASE_URL: testDatabaseUrl(),
      PINATA_JWT: 'test-jwt',
      PINATA_API_URL: fakePinata.url,
    }
    const takedown = await runBackendScript(
      'scripts/abuse-takedown.ts',
      ['--address', account.address, '--reason', 'spam campaign', '--all'],
      scriptEnv,
    )

    expect(takedown.code).toBe(0)
    expect(takedown.signal).toBeNull()
    expect(takedown.stderr).toBe('')
    expect(takedown.stdout).toContain(`blocked ${account.address}`)
    expect(takedown.stdout).toContain(`unpinned ${imageCid}`)
    expect(takedown.stdout).toContain(`unpinned ${metadataCid}`)
    expect(new Set(fakePinata.unpinned)).toStrictEqual(new Set([imageCid, metadataCid]))

    const blocked = await testPool().query<{ reason: string }>('SELECT reason FROM blocked_addresses WHERE address = $1', [account.address])
    expect(blocked.rows).toStrictEqual([{ reason: 'spam campaign' }])
    const takedowns = await testPool().query<{ cid: string; reason: string; status: string }>(
      'SELECT cid, reason, status FROM takedown_cids WHERE address = $1',
      [account.address],
    )
    expect(takedowns.rows).toHaveLength(2)
    expect(takedowns.rows).toContainEqual({ cid: imageCid, reason: 'spam campaign', status: 'unpinned' })
    expect(takedowns.rows).toContainEqual({ cid: metadataCid, reason: 'spam campaign', status: 'unpinned' })
    const sessions = await testPool().query('SELECT 1 FROM sessions WHERE address = $1', [account.address])
    expect(sessions.rowCount).toBe(0)

    const revoked = await apiFetch(backend.baseUrl, '/me', { headers: { cookie: session.cookie } })
    expect(revoked.status).toBe(401)
    const fresh = await signIn(backend.baseUrl, account)
    const blockedImage = await apiFetch(backend.baseUrl, '/uploads', {
      method: 'POST',
      headers: { cookie: fresh.cookie, 'content-type': 'image/png' },
      body: SAMPLE_PNG,
    })
    expect(blockedImage.status).toBe(403)
    expect(await blockedImage.json()).toStrictEqual({ error: 'uploads are disabled for this address' })
    const blockedMetadata = await postJson(
      backend.baseUrl,
      '/uploads/metadata',
      { name: 'Kyogre', description: 'spam' },
      { cookie: fresh.cookie },
    )
    expect(blockedMetadata.status).toBe(403)
    expect(await blockedMetadata.json()).toStrictEqual({ error: 'uploads are disabled for this address' })

    const moderation = await fetch(`${backend.baseUrl}/moderation/blocked-addresses`)
    expect(moderation.status).toBe(200)
    expect(await moderation.json()).toStrictEqual({ addresses: [account.address], campaign_ids: [] })
  })
})

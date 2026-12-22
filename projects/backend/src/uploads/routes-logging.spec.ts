import assert from 'node:assert/strict'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  captureLogLines,
  CID_V0,
  coverBytes,
  keypair,
  parseLogLines,
  resetUploadState,
  sessionCookie,
  testApp,
  testConfig,
  testPool,
} from '../test-fixtures.ts'

const PNG_BYTES = await coverBytes()
const COVER = `ipfs://${CID_V0}`

describe('upload outcome logs', () => {
  afterEach(async () => {
    vi.unstubAllGlobals()
    await resetUploadState()
  })

  it('logs image and metadata upload outcomes without bodies or secrets', async () => {
    const { lines, stream } = captureLogLines()
    const config = testConfig()
    const app = testApp({ logLevel: 'info' }, stream)
    const { address, sk } = keypair()
    const auth = await sessionCookie(app, address, sk)
    vi.stubGlobal(
      'fetch',
      vi
        .fn<() => Promise<{ ok: boolean; status: number; json: () => Promise<{ IpfsHash: string }> }>>()
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ IpfsHash: 'QmImageCid' }) })
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ IpfsHash: 'QmMetaCid' }) }),
    )

    const image = await app.inject({
      method: 'POST',
      url: '/uploads',
      headers: { cookie: auth, 'content-type': 'image/png' },
      payload: PNG_BYTES,
    })
    expect(image.statusCode).toBe(200)
    const metadataPayload = { name: 'Kyogre', description: 'private-body-marker', image: COVER }
    const metadata = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers: { cookie: auth },
      payload: metadataPayload,
    })
    expect(metadata.statusCode).toBe(200)

    const uploads = parseLogLines(lines.join('')).filter((record) => record['msg'] === 'upload completed')
    expect(uploads).toHaveLength(2)
    const expectedMetadataBytes = Buffer.byteLength(JSON.stringify(metadataPayload))
    const uploaded = await testPool().query<{ kind: string; cid: string; bytes: number }>(
      'SELECT kind, cid, bytes::int AS bytes FROM uploaded_cids ORDER BY kind',
    )
    const imageRow = uploaded.rows.find((row) => row.kind === 'image')
    const metadataRow = uploaded.rows.find((row) => row.kind === 'metadata')
    assert(imageRow !== undefined && metadataRow !== undefined)
    expect(imageRow).toMatchObject({ kind: 'image', cid: 'QmImageCid' })
    expect(imageRow.bytes).toBeGreaterThan(0)
    expect(metadataRow).toStrictEqual({ kind: 'metadata', cid: 'QmMetaCid', bytes: expectedMetadataBytes })

    const imageRecord = uploads.find((record) => record['kind'] === 'image')
    const metadataRecord = uploads.find((record) => record['kind'] === 'metadata')
    assert(imageRecord !== undefined && metadataRecord !== undefined)
    expect(imageRecord).toMatchObject({ kind: 'image', bytes: imageRow.bytes, cid: 'QmImageCid', address })
    expect(metadataRecord).toMatchObject({
      kind: 'metadata',
      bytes: expectedMetadataBytes,
      cid: 'QmMetaCid',
      address,
    })
    assert(typeof imageRecord['durationMs'] === 'number' && typeof metadataRecord['durationMs'] === 'number')
    expect(imageRecord['durationMs']).toBeGreaterThanOrEqual(0)
    expect(metadataRecord['durationMs']).toBeGreaterThanOrEqual(0)

    const output = lines.join('')
    expect(output).not.toContain('private-body-marker')
    expect(output).not.toContain(config.pinataJwt)
    expect(output).not.toContain(config.databaseUrl)
    expect(output).not.toContain(Buffer.from(config.emailEncryptionKey).toString('base64'))
    expect(output).not.toContain(auth.split('=')[1] ?? '')
  })
})

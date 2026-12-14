import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as Log from '../../../lib/log'
import { logDebug } from '../../../lib/log'
import { jsonResponse, mockFetch, textBody } from '../../../test/fetch'
import { fetchCampaignMetadata, looksResolvable, parseCampaignMetadata, resolveImageSrc, resolveIpfsUri } from './metadata'

const logDebugMock = vi.mocked(logDebug)

vi.mock('../../../lib/log', async (importOriginal) => {
  const actual = await importOriginal<typeof Log>()
  return {
    ...actual,
    logDebug: vi.fn<typeof logDebug>(),
  }
})

beforeEach(() => {
  logDebugMock.mockClear()
})

describe('resolveIpfsUri', () => {
  it('maps ipfs:// URIs onto the gateway', () => {
    expect(resolveIpfsUri('ipfs://QmExample/image.png')).toBe('https://green-cooperative-koi-991.mypinata.cloud/ipfs/QmExample/image.png')
  })

  it('passes https URLs through and trims whitespace', () => {
    expect(resolveIpfsUri('  https://example.com/m.json  ')).toBe('https://example.com/m.json')
  })

  it('rejects unsupported schemes, relative paths, and unsafe ipfs paths', () => {
    const cid = 'QmYwAPJzv9CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
    expect(resolveIpfsUri('http://example.com/m.json')).toBeNull()
    expect(resolveIpfsUri('data:text/plain,hello')).toBeNull()
    // eslint-disable-next-line no-script-url -- the test asserts that this scheme is rejected
    expect(resolveIpfsUri('javascript:alert(1)')).toBeNull()
    expect(resolveIpfsUri('/m.json')).toBeNull()
    expect(resolveIpfsUri('ipfs://')).toBeNull()
    expect(resolveIpfsUri(`ipfs://${cid}/../m.json`)).toBeNull()
    expect(resolveIpfsUri(`ipfs://${cid}/%2e%2e/m.json`)).toBeNull()
    expect(resolveIpfsUri(`ipfs://${cid}/a\\b`)).toBeNull()
    expect(resolveIpfsUri(`ipfs://${cid}/m.json?x=1`)).toBeNull()
    expect(resolveIpfsUri(`ipfs://${cid}/m.json#frag`)).toBeNull()
    expect(resolveIpfsUri('ipfs://%E0%A4%A')).toBeNull()
  })
})

describe('parseCampaignMetadata', () => {
  it('picks the known string fields', () => {
    expect(
      parseCampaignMetadata({
        name: 'Novel',
        description: 'A story',
        image: 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi',
        category: 'books',
        extra: 42,
      }),
    ).toStrictEqual({
      name: 'Novel',
      description: 'A story',
      image: 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi',
      category: 'books',
    })
  })

  it('returns null for non-objects and empty blobs', () => {
    expect(parseCampaignMetadata(null)).toBeNull()
    expect(parseCampaignMetadata('novel')).toBeNull()
    expect(parseCampaignMetadata({})).toBeNull()
    expect(parseCampaignMetadata({ name: '   ' })).toBeNull()
  })
})

describe('looksResolvable', () => {
  it('accepts real CIDs and https URLs', () => {
    expect(looksResolvable('ipfs://QmYwAPJzv9CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG')).toBe(true)
    expect(looksResolvable('ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi')).toBe(true)
    expect(looksResolvable('https://example.com/m.json')).toBe(true)
  })

  it('rejects blanks and obviously-fake ipfs pointers without fetching', async () => {
    expect(looksResolvable('  ')).toBe(false)
    expect(looksResolvable('ipfs://seed/bob')).toBe(false)
    const fetchMock = mockFetch()
    vi.stubGlobal('fetch', fetchMock)
    expect(await fetchCampaignMetadata('ipfs://seed/bob')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('rejects unsupported schemes and unsafe paths', () => {
    const cid = 'QmYwAPJzv9CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
    expect(looksResolvable('http://example.com/m.json')).toBe(false)
    expect(looksResolvable('data:text/plain,hello')).toBe(false)
    expect(looksResolvable('/m.json')).toBe(false)
    expect(looksResolvable(`ipfs://${cid}/../m.json`)).toBe(false)
  })
})

describe('fetchCampaignMetadata', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('fetches and parses the blob', async () => {
    const fetchMock = mockFetch().mockResolvedValue({
      ok: true,
      headers: new Headers({ 'content-type': 'application/json' }),
      ...jsonResponse({ image: 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi' }),
    })
    vi.stubGlobal('fetch', fetchMock)
    expect(await fetchCampaignMetadata('ipfs://QmYwAPJzv9CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG')).toStrictEqual({
      name: undefined,
      description: undefined,
      image: 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi',
      category: undefined,
    })
    const [call] = fetchMock.mock.calls
    expect(call?.[0]).toBe('https://green-cooperative-koi-991.mypinata.cloud/ipfs/QmYwAPJzv9CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG')
    expect(call?.[1]?.referrerPolicy).toBe('no-referrer')
    expect(call?.[1]?.signal).toBeInstanceOf(AbortSignal)
  })

  it('returns null without fetching on blank URIs', async () => {
    const fetchMock = mockFetch()
    vi.stubGlobal('fetch', fetchMock)
    expect(await fetchCampaignMetadata('  ')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns null without fetching unsupported schemes and unsafe paths', async () => {
    const cid = 'QmYwAPJzv9CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
    const fetchMock = mockFetch()
    vi.stubGlobal('fetch', fetchMock)
    expect(await fetchCampaignMetadata('http://example.com/m.json')).toBeNull()
    expect(await fetchCampaignMetadata('data:text/plain,hello')).toBeNull()
    expect(await fetchCampaignMetadata(`ipfs://${cid}/../m.json`)).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(logDebugMock).not.toHaveBeenCalled()
  })

  it('logs HTTP errors and network failures at debug', async () => {
    const networkFailure = new Error('offline')
    vi.stubGlobal('fetch', mockFetch().mockResolvedValue({ ok: false, status: 503, json: () => Promise.resolve({}) }))
    expect(await fetchCampaignMetadata('https://example.com/m.json')).toBeNull()
    expect(logDebugMock).toHaveBeenCalledWith('metadata-load', expect.any(Error))
    vi.stubGlobal('fetch', mockFetch().mockRejectedValue(networkFailure))
    expect(await fetchCampaignMetadata('https://example.com/m.json')).toBeNull()
    expect(logDebugMock).toHaveBeenLastCalledWith('metadata-load', networkFailure)
  })

  it('treats the URI itself as the image when it serves raw image bytes', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch().mockResolvedValue({
        ok: true,
        headers: new Headers({ 'content-type': 'image/png' }),
        json: () => Promise.reject(new Error('not json')),
      }),
    )
    expect(await fetchCampaignMetadata('ipfs://QmdXogkkm6cbwLar1CtQE5JR45vgT3PFwDxAdajpM519yn')).toStrictEqual({
      image: 'ipfs://QmdXogkkm6cbwLar1CtQE5JR45vgT3PFwDxAdajpM519yn',
    })
  })

  it('returns null for non-JSON, non-image blobs', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch().mockResolvedValue({
        ok: true,
        headers: new Headers(),
        body: textBody('not json'),
        json: () => Promise.reject(new Error('not json')),
      }),
    )
    expect(await fetchCampaignMetadata('https://example.com/file.bin')).toBeNull()
    expect(logDebugMock).toHaveBeenCalledWith('metadata-load', expect.any(Error))
  })

  it('rejects a declared oversized body without reading it', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch().mockResolvedValue({
        ok: true,
        headers: new Headers({ 'content-type': 'application/json', 'content-length': '262145' }),
        ...jsonResponse({ name: 'Oversized' }),
      }),
    )
    expect(await fetchCampaignMetadata('https://example.com/m.json')).toBeNull()
    expect(logDebugMock).toHaveBeenCalledWith('metadata-load', expect.any(Error))
  })

  it('stops reading a chunked body past the cap', async () => {
    const oversized = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(262_144))
        controller.enqueue(new Uint8Array(1))
        controller.close()
      },
    })
    vi.stubGlobal(
      'fetch',
      mockFetch().mockResolvedValue({
        ok: true,
        headers: new Headers({ 'content-type': 'application/json' }),
        body: oversized,
        json: () => Promise.resolve({ name: 'Oversized' }),
      }),
    )
    expect(await fetchCampaignMetadata('https://example.com/m.json')).toBeNull()
  })

  it('rejects a response without a body', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch().mockResolvedValue({
        ok: true,
        headers: new Headers({ 'content-type': 'application/json' }),
        body: null,
        json: () => Promise.resolve({ name: 'No body' }),
      }),
    )
    expect(await fetchCampaignMetadata('https://example.com/m.json')).toBeNull()
  })
})

describe('IPFS gateway configuration', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('uses VITE_IPFS_GATEWAY and normalizes the trailing slash', () => {
    vi.stubEnv('VITE_IPFS_GATEWAY', '  https://gateway.example/ipfs///  ')

    expect(resolveIpfsUri('ipfs://QmExample/image.png')).toBe('https://gateway.example/ipfs/QmExample/image.png')
  })

  it('falls back to the default for a blank gateway', () => {
    vi.stubEnv('VITE_IPFS_GATEWAY', '   ')

    expect(resolveIpfsUri('ipfs://QmExample/image.png')).toBe('https://green-cooperative-koi-991.mypinata.cloud/ipfs/QmExample/image.png')
  })
})

describe('resolveImageSrc', () => {
  it('prefers the blob image field', () => {
    expect(
      resolveImageSrc('ipfs://QmYwAPJzv9CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG', {
        image: 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi',
      }),
    ).toBe('https://green-cooperative-koi-991.mypinata.cloud/ipfs/bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi')
  })

  it('falls back to the URI itself only for ipfs direct image links', () => {
    const cid = 'QmYwAPJzv9CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
    expect(resolveImageSrc(`ipfs://${cid}/cover.jpg`, null)).toBe(`https://green-cooperative-koi-991.mypinata.cloud/ipfs/${cid}/cover.jpg`)
    expect(resolveImageSrc('https://example.com/cover.jpg', null)).toBeNull()
    expect(resolveImageSrc(`ipfs://${cid}`, null)).toBeNull()
  })

  it('handles a long ipfs image URI', () => {
    const cid = 'QmYwAPJzv9CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
    const image = `ipfs://${cid}/${'a'.repeat(10_000)}.png`
    expect(resolveImageSrc(image, null)).toBe(`https://green-cooperative-koi-991.mypinata.cloud/ipfs/${cid}/${'a'.repeat(10_000)}.png`)
    expect(resolveImageSrc(`ipfs://${cid}/${'a'.repeat(10_000)}.txt`, null)).toBeNull()
  })

  it('rejects non-ipfs cover fields and unsafe paths', () => {
    const cid = 'QmYwAPJzv9CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
    // eslint-disable-next-line no-script-url -- the test asserts that this scheme is rejected
    for (const image of ['https://example.com/x.png', 'http://example.com/x.png', 'data:image/png;base64,AAAA', 'javascript:alert(1)']) {
      expect(resolveImageSrc(`ipfs://${cid}`, { image })).toBeNull()
    }
    expect(resolveImageSrc('http://example.com/cover.jpg', null)).toBeNull()
    expect(resolveImageSrc('data:image/png;base64,AAAA', null)).toBeNull()
    // eslint-disable-next-line no-script-url -- the test asserts that this scheme is rejected
    expect(resolveImageSrc('javascript:alert(1).png', null)).toBeNull()
    expect(resolveImageSrc(`ipfs://${cid}/../cover.png`, null)).toBeNull()
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveIpfsUri } from './ipfs'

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

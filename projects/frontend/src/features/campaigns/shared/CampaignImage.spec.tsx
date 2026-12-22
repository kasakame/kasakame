import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { jsonResponse, mockFetch } from '../../../test/fetch'
import CampaignImage from './CampaignImage'
import { clearCampaignMetadataCache } from './useCampaignMetadata'

describe('CampaignImage', () => {
  beforeEach(() => {
    clearCampaignMetadataCache()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('renders provided catalog metadata without fetching', () => {
    const fetchMock = mockFetch()
    vi.stubGlobal('fetch', fetchMock)
    render(
      <CampaignImage
        metadataUri="ipfs://QmMetadata"
        title="Catalog"
        metadata={{ image: 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi' }}
      />,
    )

    expect(screen.getByAltText('Catalog').getAttribute('src')).toBe(
      'https://green-cooperative-koi-991.mypinata.cloud/ipfs/bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi',
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('renders the blob image through the gateway', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch().mockResolvedValue({
        ok: true,
        headers: new Headers({ 'content-type': 'application/json' }),
        ...jsonResponse({ image: 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi' }),
      }),
    )
    render(<CampaignImage metadataUri="ipfs://QmYwAPJzv9CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG" title="Novel" />)
    const img = await screen.findByAltText('Novel')
    expect(img.getAttribute('src')).toBe(
      'https://green-cooperative-koi-991.mypinata.cloud/ipfs/bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi',
    )
    expect(img.getAttribute('referrerpolicy')).toBe('no-referrer')
  })

  it('renders a raw image CID without a file extension', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch().mockResolvedValue({
        ok: true,
        headers: new Headers({ 'content-type': 'image/png' }),
        json: () => Promise.reject(new Error('not json')),
      }),
    )
    render(<CampaignImage metadataUri="ipfs://QmdXogkkm6cbwLar1CtQE5JR45vgT3PFwDxAdajpM519yn" title="Kyogre" />)
    await waitFor(() => {
      expect(screen.getByAltText('Kyogre').getAttribute('src')).toBe(
        'https://green-cooperative-koi-991.mypinata.cloud/ipfs/QmdXogkkm6cbwLar1CtQE5JR45vgT3PFwDxAdajpM519yn',
      )
    })
  })

  it('renders the placeholder fallback for blank URIs', () => {
    render(<CampaignImage metadataUri="  " title="Novel" />)
    const img = screen.getByAltText('Novel')
    expect(img.getAttribute('src')?.startsWith('data:image/svg+xml')).toBe(true)
  })

  it('shows the placeholder for a non-ipfs cover', async () => {
    const fetchMock = mockFetch().mockResolvedValue({
      ok: true,
      headers: new Headers({ 'content-type': 'application/json' }),
      ...jsonResponse({ image: 'https://example.com/cover.jpg' }),
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<CampaignImage metadataUri="ipfs://QmYwAPJzv9CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG" title="Novel" />)
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled()
    })
    expect(screen.getByAltText('Novel').getAttribute('src')?.startsWith('data:image/svg+xml')).toBe(true)
  })

  it('shows the placeholder fallback when the image fails to load', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch().mockResolvedValue({
        ok: true,
        headers: new Headers({ 'content-type': 'application/json' }),
        ...jsonResponse({ image: 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi' }),
      }),
    )
    render(<CampaignImage metadataUri="ipfs://QmYwAPJzv9CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG" title="Novel" />)
    const img = await screen.findByAltText('Novel')
    expect(img.getAttribute('src')).toBe(
      'https://green-cooperative-koi-991.mypinata.cloud/ipfs/bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi',
    )
    fireEvent.error(img)
    expect(screen.getByAltText('Novel').getAttribute('src')?.startsWith('data:image/svg+xml')).toBe(true)
  })

  it('retries the image when the source changes after a failure', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce({
          ok: true,
          headers: new Headers({ 'content-type': 'application/json' }),
          ...jsonResponse({ image: 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi' }),
        })
        .mockResolvedValueOnce({
          ok: true,
          headers: new Headers({ 'content-type': 'application/json' }),
          ...jsonResponse({ image: 'ipfs://QmdXogkkm6cbwLar1CtQE5JR45vgT3PFwDxAdajpM519yn' }),
        }),
    )
    const { rerender } = render(<CampaignImage metadataUri="ipfs://QmYwAPJzv9CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG" title="Novel" />)
    const img = await screen.findByAltText('Novel')
    expect(img).toHaveAttribute(
      'src',
      'https://green-cooperative-koi-991.mypinata.cloud/ipfs/bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi',
    )
    fireEvent.error(img)
    expect(screen.getByAltText('Novel').getAttribute('src')?.startsWith('data:image/svg+xml')).toBe(true)

    rerender(<CampaignImage metadataUri="ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi" title="Novel" />)
    await waitFor(() => {
      expect(screen.getByAltText('Novel')).toHaveAttribute(
        'src',
        'https://green-cooperative-koi-991.mypinata.cloud/ipfs/QmdXogkkm6cbwLar1CtQE5JR45vgT3PFwDxAdajpM519yn',
      )
    })
  })
})

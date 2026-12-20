import { useEffect, useState } from 'react'
import type { CampaignMetadata } from './metadata'
import { fetchCampaignMetadata } from './metadata'

// Metadata blobs are immutable per URI; caching the promise dedupes the list and detail views.
const metadataCache = new Map<string, Promise<CampaignMetadata | null>>()

/**
 * Load metadata once per URI, sharing the in-flight request across callers.
 *
 * @param metadataUri The `metadataUri` pointer.
 * @returns The parsed metadata, or null.
 */
function loadMetadata(metadataUri: string): Promise<CampaignMetadata | null> {
  const cached = metadataCache.get(metadataUri)
  if (cached !== undefined) return cached
  const pending = fetchCampaignMetadata(metadataUri).then((metadata) => {
    // Successful blobs are immutable; failures retry on the next mount instead of caching null forever.
    if (metadata === null) metadataCache.delete(metadataUri)
    return metadata
  })
  metadataCache.set(metadataUri, pending)
  return pending
}

/** Drop every cached metadata blob (tests and explicit refreshes). */
export function clearCampaignMetadataCache(): void {
  metadataCache.clear()
}

/**
 * Load the off-chain metadata blob for a `metadataUri`; null while blank/failed.
 *
 * @param metadataUri The `metadataUri` pointer.
 * @returns The parsed metadata, or null.
 */
export function useCampaignMetadata(metadataUri: string): CampaignMetadata | null {
  const [loaded, setLoaded] = useState<{ uri: string; metadata: CampaignMetadata } | null>(null)

  useEffect(() => {
    if (metadataUri.trim() === '') return
    let cancelled = false
    // fetchCampaignMetadata resolves null on every failure path, so no catch is needed.
    void loadMetadata(metadataUri).then((result) => {
      if (!cancelled && result !== null) setLoaded({ uri: metadataUri, metadata: result })
    })
    return () => {
      cancelled = true
    }
  }, [metadataUri])

  if (loaded?.uri !== metadataUri) return null
  return loaded.metadata
}

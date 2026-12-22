import { useState } from 'react'
import type { CampaignMetadata } from './metadata'
import { resolveImageSrc } from './metadata'
import { useCampaignMetadata } from './useCampaignMetadata'

interface CampaignImageProps {
  metadataUri: string
  title: string
  className?: string
  metadata?: CampaignMetadata | null | undefined
}

const FALLBACK_SRC = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450" viewBox="0 0 800 450"><rect width="800" height="450" fill="#e2e8f0"/><g fill="none" stroke="#4a5568" stroke-width="14" opacity="0.6"><rect x="344" y="172" width="112" height="106" rx="12"/><circle cx="376" cy="206" r="9" fill="#4a5568" stroke="none"/><path d="M344 254l30-30 22 22 28-28 32 32v28H344z" fill="#4a5568" stroke="none"/></g></svg>',
)}`

/**
 * Campaign cover from the metadata blob; always the same element so cards keep a consistent height, falling back to a placeholder.
 *
 * @param root0 Component props.
 * @param root0.metadataUri On-chain metadata pointer.
 * @param root0.title Alt text for the image.
 * @param root0.className Optional Tailwind classes for the image.
 * @param root0.metadata Metadata already served by the backend catalog, when available.
 * @returns The cover image, or the placeholder fallback.
 */
const CampaignImage = ({ metadataUri, title, className, metadata }: CampaignImageProps) => {
  const loadedMetadata = useCampaignMetadata(metadataUri, metadata)
  // Track the broken source so a new image gets another chance without an effect.
  const [brokenSrc, setBrokenSrc] = useState<string | null>(null)

  const src = resolveImageSrc(metadataUri, loadedMetadata)
  const displaySrc = src !== null && src !== brokenSrc ? src : FALLBACK_SRC

  return (
    <img
      src={displaySrc}
      alt={title}
      loading="lazy"
      referrerPolicy="no-referrer"
      className={className}
      onError={() => {
        setBrokenSrc(src)
      }}
    />
  )
}

export default CampaignImage

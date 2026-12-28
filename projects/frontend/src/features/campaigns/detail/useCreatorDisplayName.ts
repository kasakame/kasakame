import { useEffect, useState } from 'react'
import { fetchPublicDisplayName } from '../../../lib/backend'

/**
 * Resolve a creator's public display name, falling back to null when unavailable.
 *
 * @param creator Creator address.
 * @returns Display name for that address, or null while loading or when unavailable.
 */
export function useCreatorDisplayName(creator: string): string | null {
  const [profile, setProfile] = useState<{ creator: string; name: string | null } | null>(null)
  useEffect(() => {
    if (creator === '') return
    let cancelled = false
    void fetchPublicDisplayName(creator).then((name) => {
      if (!cancelled) setProfile({ creator, name })
    })
    return () => {
      cancelled = true
    }
  }, [creator])
  return profile?.creator === creator ? profile.name : null
}

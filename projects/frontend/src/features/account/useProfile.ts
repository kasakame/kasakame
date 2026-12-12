import { useNetwork, useWallet } from '@txnlab/use-wallet-react'
import type { Dispatch, SetStateAction } from 'react'
import { useEffect, useState } from 'react'
import { adaptSignData, adaptSignTransaction, fetchMyProfile, saveProfile } from '../../lib/backend'
import { orEmpty } from '../../utils/orEmpty'

export interface ProfileState {
  activeAddress: string | null
  loading: boolean
  saving: boolean
  displayName: string
  setDisplayName: Dispatch<SetStateAction<string>>
  bio: string
  setBio: Dispatch<SetStateAction<string>>
  avatarCid: string
  setAvatarCid: Dispatch<SetStateAction<string>>
  email: string
  setEmail: Dispatch<SetStateAction<string>>
  error: string | null
  success: string | null
  loadError: string | null
  retry: () => void
  save: () => Promise<void>
}

/**
 * Load and save the connected wallet's profile.
 *
 * @returns Profile state and handlers.
 */
export function useProfile(): ProfileState {
  const { activeAddress, signData, signTransactions } = useWallet()
  const { activeNetworkConfig } = useNetwork()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [displayName, setDisplayName] = useState('')
  const [bio, setBio] = useState('')
  const [avatarCid, setAvatarCid] = useState('')
  const [email, setEmail] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [baseline, setBaseline] = useState<{ display_name: string; bio: string; avatar_cid: string; email: string }>({
    display_name: '',
    bio: '',
    avatar_cid: '',
    email: '',
  })

  useEffect(() => {
    if (!activeAddress) {
      setLoading(false)
      return
    }
    setLoading(true)
    setLoadError(null)
    let cancelled = false

    void fetchMyProfile({
      address: activeAddress,
      chainId: activeNetworkConfig.caipChainId,
      sign: adaptSignData(signData),
      signTxn: adaptSignTransaction(signTransactions),
      onFallback: setLoadError,
    })
      .then((p) => {
        if (!cancelled) {
          setLoadError(null)
          const loaded = {
            display_name: orEmpty(p?.display_name ?? null),
            bio: orEmpty(p?.bio ?? null),
            avatar_cid: orEmpty(p?.avatar_cid ?? null),
            email: orEmpty(p?.email ?? null),
          }
          setBaseline(loaded)
          setDisplayName(loaded.display_name)
          setBio(loaded.bio)
          setAvatarCid(loaded.avatar_cid)
          setEmail(loaded.email)
        }
      })
      .catch(() => {
        if (!cancelled) setLoadError('Could not load your profile. Please try again.')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [activeAddress, activeNetworkConfig.caipChainId, signData, signTransactions, reloadKey])

  const save = async (): Promise<void> => {
    // Defensive: the form only renders while connected, so this is unreachable in the UI.
    /* v8 ignore next */
    if (!activeAddress) {
      setError('Wallet not connected.')
      return
    }
    setSaving(true)
    setError(null)
    setSuccess(null)
    try {
      const changes: { displayName?: string; bio?: string; avatarCid?: string; email?: string } = {}
      if (displayName !== baseline.display_name) changes.displayName = displayName
      if (bio !== baseline.bio) changes.bio = bio
      if (avatarCid !== baseline.avatar_cid) changes.avatarCid = avatarCid
      if (email !== baseline.email) changes.email = email
      if (Object.keys(changes).length === 0) {
        setSuccess('No changes.')
        return
      }
      const updated = await saveProfile({
        address: activeAddress,
        chainId: activeNetworkConfig.caipChainId,
        sign: adaptSignData(signData),
        signTxn: adaptSignTransaction(signTransactions),
        onFallback: setError,
        ...changes,
      })
      const saved = {
        display_name: orEmpty(updated.display_name),
        bio: orEmpty(updated.bio),
        avatar_cid: orEmpty(updated.avatar_cid),
        email: orEmpty(updated.email),
      }
      setBaseline(saved)
      setDisplayName(saved.display_name)
      setBio(saved.bio)
      setAvatarCid(saved.avatar_cid)
      setEmail(saved.email)
      setError(null)
      setSuccess('Profile saved.')
    } catch (saveError) {
      /* v8 ignore next - saveProfile always throws Error; the String fallback is defensive. */
      setError(saveError instanceof Error ? saveError.message : String(saveError))
    } finally {
      setSaving(false)
    }
  }

  return {
    activeAddress,
    loading,
    saving,
    displayName,
    setDisplayName,
    bio,
    setBio,
    avatarCid,
    setAvatarCid,
    email,
    setEmail,
    error,
    success,
    loadError,
    retry: () => {
      setReloadKey((key) => key + 1)
    },
    save,
  }
}

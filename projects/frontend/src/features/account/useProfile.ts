import { useNetwork, useWallet } from '@txnlab/use-wallet-react'
import type { Dispatch, SetStateAction } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  adaptSignData,
  adaptSignTransaction,
  backendUrl,
  fetchMyProfile,
  IMAGE_MIME_TYPES,
  MAX_IMAGE_BYTES,
  saveProfile,
  uploadAvatar,
} from '../../lib/backend'

export interface ProfileState {
  activeAddress: string | null
  loading: boolean
  saving: boolean
  displayName: string
  setDisplayName: Dispatch<SetStateAction<string>>
  bio: string
  setBio: Dispatch<SetStateAction<string>>
  avatarCid: string
  avatarFile: File | null
  avatarUploadAvailable: boolean
  selectAvatar: (file: File) => void
  clearAvatar: () => void
  email: string
  setEmail: Dispatch<SetStateAction<string>>
  error: string | null
  success: string | null
  loadError: string | null
  retry: () => void
  save: () => Promise<void>
}

interface ProfileFields {
  display_name: string
  bio: string
  avatar_cid: string
  email: string
}

function profileFields(profile: Partial<Record<keyof ProfileFields, string | null>> | null): ProfileFields {
  return {
    display_name: profile?.display_name ?? '',
    bio: profile?.bio ?? '',
    avatar_cid: profile?.avatar_cid ?? '',
    email: profile?.email ?? '',
  }
}

/**
 * Load and save the connected wallet's profile.
 *
 * @returns Profile state and handlers.
 */
export function useProfile(): ProfileState {
  const { activeAddress, signData, signTransactions } = useWallet()
  const { activeNetworkConfig } = useNetwork()
  // useWallet returns new signer closures on each render; keep refs so the load effect only reruns when the profile scope changes.
  const signDataRef = useRef(signData)
  const signTransactionsRef = useRef(signTransactions)
  signDataRef.current = signData
  signTransactionsRef.current = signTransactions
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [displayName, setDisplayName] = useState('')
  const [bio, setBio] = useState('')
  const [avatarCid, setAvatarCid] = useState('')
  const [avatarFile, setAvatarFile] = useState<File | null>(null)
  const [email, setEmail] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [baseline, setBaseline] = useState<ProfileFields>({
    display_name: '',
    bio: '',
    avatar_cid: '',
    email: '',
  })

  const applySaved = useCallback((profile: ProfileFields): void => {
    setBaseline(profile)
    setDisplayName(profile.display_name)
    setBio(profile.bio)
    setAvatarCid(profile.avatar_cid)
    setEmail(profile.email)
  }, [])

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
      sign: adaptSignData(signDataRef.current),
      signTxn: adaptSignTransaction(signTransactionsRef.current),
      onFallback: setLoadError,
    })
      .then((p) => {
        if (!cancelled) {
          setLoadError(null)
          applySaved(profileFields(p))
          setAvatarFile(null)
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
  }, [activeAddress, activeNetworkConfig.caipChainId, applySaved, reloadKey])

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
      if (avatarFile === null && avatarCid !== baseline.avatar_cid) changes.avatarCid = avatarCid
      if (email !== baseline.email) changes.email = email
      if (avatarFile === null && Object.keys(changes).length === 0) {
        setSuccess('No changes.')
        return
      }
      if (avatarFile !== null) {
        const uploadedCid = await uploadAvatar({
          baseUrl: backendUrl(),
          address: activeAddress,
          chainId: activeNetworkConfig.caipChainId,
          sign: adaptSignData(signData),
          signTxn: adaptSignTransaction(signTransactions),
          onFallback: setError,
          file: avatarFile,
        })
        setAvatarFile(null)
        setAvatarCid(uploadedCid)
        changes.avatarCid = uploadedCid
      }
      const updated = await saveProfile({
        address: activeAddress,
        chainId: activeNetworkConfig.caipChainId,
        sign: adaptSignData(signData),
        signTxn: adaptSignTransaction(signTransactions),
        onFallback: setError,
        ...changes,
      })
      const saved = profileFields(updated)
      applySaved(saved)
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
    avatarFile,
    avatarUploadAvailable: backendUrl() !== '',
    selectAvatar: (file) => {
      if (!IMAGE_MIME_TYPES.includes(file.type)) {
        setError('Avatars must be PNG, JPEG, WebP, or GIF.')
        return
      }
      if (file.size > MAX_IMAGE_BYTES) {
        setError('Avatar images must be 5 MiB or smaller.')
        return
      }
      setError(null)
      setAvatarFile(file)
    },
    clearAvatar: () => {
      setAvatarFile(null)
      setAvatarCid('')
      setError(null)
    },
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

import { SECONDS_PER_DAY } from '@kasakame/constants'
import type { SdkError } from '@kasakame/sdk'
import { classifyError } from '@kasakame/sdk'
import { useNetwork, useWallet } from '@txnlab/use-wallet-react'
import { useEffect, useRef, useState } from 'react'
import { fetchChainTimestamp } from '../../../lib/algorand'
import { codeMessage } from '../../../lib/errors'
import { formatDeadline, toDateTimeLocal } from '../../../lib/format'
import { logError } from '../../../lib/log'
import { ensureLiveSessionFor } from '../../../lib/session'
import { createCampaign, deleteCampaign, registerCampaign } from '../../../lib/transaction'
import { disconnectQuietly, getWalletManager } from '../../../lib/wallets'
import { appIdFromEnv } from '../../../utils/network/getAlgoClientConfigs'
import type { PendingRegistrationScope } from './pendingRegistration'
import { clearPendingRegistration, loadPendingRegistration, savePendingRegistration } from './pendingRegistration'
import {
  DEADLINE_BUFFER_SECONDS,
  DEFAULT_DURATION_DAYS,
  MAX_DURATION_DAYS,
  MIN_DURATION_DAYS,
  createFailure,
  parseDeadline,
  uploadAttachments,
  validateCreate,
} from './submission'

// Matches the backend upload body cap.
export const MAX_COVER_BYTES = 5_242_880

/**
 * The create-time registration failure copy, with the SDK code's message when one is mapped.
 *
 * @param error The registration failure from `createCampaign`.
 * @returns The user-facing retry copy.
 */
function registrationFailureMessage(error: SdkError): string {
  const reason = codeMessage(error.code)
  return reason === undefined
    ? 'Campaign created, but registration failed. Resume registration to finish.'
    : `Campaign created, but registration failed: ${reason} Resume registration to finish.`
}

/**
 * The retry-registration failure copy, with the SDK code's message when one is mapped.
 *
 * @param appId Campaign application id.
 * @param error The failure from `registerCampaign`.
 * @returns The user-facing copy.
 */
function retryRegistrationMessage(appId: bigint, error: unknown): string {
  const reason = codeMessage(classifyError(error).code)
  return reason === undefined
    ? `Registration for app #${appId.toString()} still failed. Please try again.`
    : `Registration for app #${appId.toString()} still failed: ${reason} Please try again.`
}

/**
 * Cover selection with the local size cap.
 *
 * @param file Chosen file, or null when the picker was cleared.
 * @returns The accepted file and any size message.
 */
function coverSelection(file: File | null): { file: File | null; message: string | null } {
  return file !== null && file.size > MAX_COVER_BYTES
    ? { file: null, message: 'Cover images must be 5 MiB or smaller.' }
    : { file, message: null }
}

export interface CreateCampaignState {
  title: string
  setTitle: (value: string) => void
  imageFile: File | null
  setImageFile: (value: File | null) => void
  description: string
  setDescription: (value: string) => void
  category: string
  setCategory: (value: string) => void
  goal: string
  setGoal: (value: string) => void
  deadline: string
  setDeadline: (value: string) => void
  busy: boolean
  message: string | null
  unregistered: { appId: bigint } | null
  canSubmit: boolean
  deadlinePreview: string | undefined
  minDeadline: string | undefined
  maxDeadline: string | undefined
  handleSubmit: () => Promise<void>
  handleRetryRegistration: () => Promise<void>
  handleDeleteUnregistered: () => Promise<void>
  handleDismissRegistration: () => void
}

/**
 * Own the create-campaign form state, validation, uploads, and registration retry.
 *
 * @param onCreated Called with the new app id after a successful create.
 * @returns The form state and submit handlers.
 */
export function useCreateCampaign(onCreated: (appId: bigint) => void): CreateCampaignState {
  const { activeAddress, activeWallet, signData, signTransactions, transactionSigner } = useWallet()
  const { activeNetworkConfig } = useNetwork()
  const [title, setTitle] = useState('')
  const [imageFile, setImageFile] = useState<File | null>(null)
  const [description, setDescription] = useState('')
  const [category, setCategory] = useState('')
  const [goal, setGoal] = useState('')
  const [deadline, setDeadline] = useState('')
  const [chainNow, setChainNow] = useState<bigint | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [unregistered, setUnregistered] = useState<{ appId: bigint } | null>(null)
  const deadlineEdited = useRef(false)

  const storageScope = (address: string): PendingRegistrationScope => ({
    network: activeNetworkConfig.caipChainId ?? '',
    registryAppId: appIdFromEnv('VITE_REGISTRY_APP_ID'),
    address,
  })

  const selectImageFile = (file: File | null) => {
    const selection = coverSelection(file)
    setImageFile(selection.file)
    setMessage(selection.message)
  }

  const selectDeadline = (value: string) => {
    deadlineEdited.current = true
    setDeadline(value)
  }

  const canSubmit =
    title.trim() !== '' &&
    imageFile !== null &&
    description.trim() !== '' &&
    goal.trim() !== '' &&
    !busy &&
    unregistered === null &&
    Boolean(activeAddress && transactionSigner)

  useEffect(() => {
    let cancelled = false
    void fetchChainTimestamp()
      .then((now) => {
        if (cancelled) return
        setChainNow(now)
        // Keep a deadline the user already typed; the chain time only sets the default.
        if (!deadlineEdited.current) setDeadline(toDateTimeLocal(now + BigInt(DEFAULT_DURATION_DAYS * SECONDS_PER_DAY)))
      })
      .catch(() => {
        if (!cancelled) setMessage('Could not read the chain time. Reload the page and try again.')
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    setUnregistered(
      activeAddress === null
        ? null
        : loadPendingRegistration({
            network: activeNetworkConfig.caipChainId ?? '',
            registryAppId: appIdFromEnv('VITE_REGISTRY_APP_ID'),
            address: activeAddress,
          }),
    )
  }, [activeAddress, activeNetworkConfig.caipChainId])

  const chosenDeadlinePreview = parseDeadline(deadline)
  const deadlinePreview = chosenDeadlinePreview === undefined ? undefined : formatDeadline(chosenDeadlinePreview)
  const minDeadline =
    chainNow === null ? undefined : toDateTimeLocal(chainNow + BigInt(MIN_DURATION_DAYS * SECONDS_PER_DAY + DEADLINE_BUFFER_SECONDS))
  const maxDeadline = chainNow === null ? undefined : toDateTimeLocal(chainNow + BigInt(MAX_DURATION_DAYS * SECONDS_PER_DAY))

  const handleCreateError = (error: unknown, fallback?: string) => {
    const failure = createFailure(error, Boolean(activeWallet), fallback)
    if (failure.disconnect && activeWallet) void disconnectQuietly(activeWallet)
    setMessage(failure.message)
  }

  const handleSubmit = async () => {
    // Defensive: the submit button is disabled while disconnected, so this is unreachable in the UI.
    /* v8 ignore next */
    if (!activeAddress) return
    // Defensive: canSubmit requires a cover and description, so this is unreachable in the UI.
    /* v8 ignore next */
    if (imageFile === null || description.trim() === '') return

    setBusy(true)
    setMessage(null)
    try {
      const validated = await validateCreate({ title, description, goal, deadline, address: activeAddress })
      if ('message' in validated) {
        setMessage(validated.message)
        return
      }
      await ensureLiveSessionFor(getWalletManager(), activeWallet)
      const uploaded = await uploadAttachments({
        address: activeAddress,
        chainId: activeNetworkConfig.caipChainId,
        signData,
        signTransactions,
        title,
        description,
        category,
        file: imageFile,
      })
      if ('message' in uploaded) {
        setMessage(uploaded.message)
        return
      }
      const result = await createCampaign(
        { address: activeAddress, signer: transactionSigner },
        title.trim(),
        uploaded.metadataUri.trim(),
        validated.goalMicroAlgos,
        validated.chosenDeadline,
      )
      if (!result.registration.ok) {
        logError('create-register', result.registration.error)
        savePendingRegistration(storageScope(activeAddress), result.appId)
        setUnregistered({ appId: result.appId })
        setMessage(registrationFailureMessage(result.registration.error))
        return
      }
      clearPendingRegistration(storageScope(activeAddress))
      onCreated(result.appId)
    } catch (error) {
      handleCreateError(error)
    } finally {
      setBusy(false)
    }
  }

  const handleRetryRegistration = async () => {
    /* v8 ignore next -- the retry button only renders with a pending app id and a live signer */
    if (!unregistered || !activeAddress) return
    setBusy(true)
    setMessage(null)
    try {
      await ensureLiveSessionFor(getWalletManager(), activeWallet)
      await registerCampaign(unregistered.appId, { address: activeAddress, signer: transactionSigner })
      clearPendingRegistration(storageScope(activeAddress))
      setUnregistered(null)
      onCreated(unregistered.appId)
    } catch (error) {
      handleCreateError(error, retryRegistrationMessage(unregistered.appId, error))
    } finally {
      setBusy(false)
    }
  }

  // Delete recovery: a campaign whose registration cannot succeed still holds the creator's ALGO.
  const handleDeleteUnregistered = async () => {
    /* v8 ignore next -- the delete button only renders with a pending app id and a live signer */
    if (!unregistered || !activeAddress) return
    setBusy(true)
    setMessage(null)
    try {
      await ensureLiveSessionFor(getWalletManager(), activeWallet)
      await deleteCampaign(unregistered.appId, { address: activeAddress, signer: transactionSigner })
      clearPendingRegistration(storageScope(activeAddress))
      setUnregistered(null)
      setMessage('Unregistered campaign deleted. The locked ALGO returns to your wallet.')
    } catch (error) {
      handleCreateError(error, 'Could not delete the unregistered campaign. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  const handleDismissRegistration = () => {
    /* v8 ignore next -- the dismiss button only renders for a connected wallet */
    if (activeAddress === null) return
    clearPendingRegistration(storageScope(activeAddress))
    setUnregistered(null)
  }

  return {
    title,
    setTitle,
    imageFile,
    setImageFile: selectImageFile,
    description,
    setDescription,
    category,
    setCategory,
    goal,
    setGoal,
    deadline,
    setDeadline: selectDeadline,
    busy,
    message,
    unregistered,
    canSubmit,
    deadlinePreview,
    minDeadline,
    maxDeadline,
    handleSubmit,
    handleRetryRegistration,
    handleDeleteUnregistered,
    handleDismissRegistration,
  }
}

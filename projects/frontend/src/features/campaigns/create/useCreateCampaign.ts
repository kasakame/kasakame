import {
  MAX_CAMPAIGN_DURATION_SECONDS,
  MAX_GOAL_MICRO_ALGOS,
  MAX_METADATA_URI_BYTES,
  MAX_TITLE_BYTES,
  MIN_CAMPAIGN_DURATION_SECONDS,
  SECONDS_PER_DAY,
} from '@kasakame/constants'
import { classifyChainError } from '@kasakame/sdk'
import { useNetwork, useWallet } from '@txnlab/use-wallet-react'
import { useEffect, useState } from 'react'
import { fetchChainTimestamp } from '../../../lib/algorand'
import { adaptSignData, adaptSignTransaction, backendUrl, uploadCover, uploadMetadata } from '../../../lib/backend'
import { codeMessage, errorMessage } from '../../../lib/errors'
import { formatDeadline, parseAlgoToMicroAlgos, toDateTimeLocal } from '../../../lib/format'
import { logError } from '../../../lib/log'
import { ensureLiveSessionFor } from '../../../lib/session'
import { createCampaign, registerCampaign } from '../../../lib/transaction'
import { disconnectQuietly, getWalletManager } from '../../../lib/wallets'
import { clearPendingRegistration, loadPendingRegistration, savePendingRegistration } from './pendingRegistration'

// Keep in sync with Campaign.MIN_DURATION_SECONDS and MAX_DURATION_SECONDS.
const MIN_DURATION_DAYS = MIN_CAMPAIGN_DURATION_SECONDS / SECONDS_PER_DAY
const MAX_DURATION_DAYS = MAX_CAMPAIGN_DURATION_SECONDS / SECONDS_PER_DAY
const DEFAULT_DURATION_DAYS = 30
// The create transaction lands in a later block, so keep a margin over the 24-hour minimum.
const DEADLINE_BUFFER_SECONDS = 300
const MILLIS_PER_SECOND = 1000
// Matches the backend upload body cap.
export const MAX_COVER_BYTES = 5_242_880

/**
 * The create-time registration failure copy, with the SDK code's message when one is mapped.
 *
 * @param error The registration failure from `createCampaign`.
 * @returns The user-facing retry copy.
 */
function registrationFailureMessage(error: unknown): string {
  const reason = error === undefined ? undefined : codeMessage(classifyChainError(error).code)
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
  const reason = codeMessage(classifyChainError(error).code)
  return reason === undefined
    ? `Registration for app #${appId.toString()} still failed. Please try again.`
    : `Registration for app #${appId.toString()} still failed: ${reason} Please try again.`
}

/**
 * Parse a `datetime-local` value as a local date and time.
 *
 * @param value The input value.
 * @returns UNIX seconds, or undefined when the value is empty or invalid.
 */
export function parseDeadline(value: string): bigint | undefined {
  if (value === '') return undefined
  const milliseconds = new Date(value).getTime()
  if (!Number.isFinite(milliseconds)) return undefined
  return BigInt(Math.floor(milliseconds / MILLIS_PER_SECOND))
}

interface ValidationError {
  message: string
}

interface ValidatedForm {
  goalMicroAlgos: bigint
  chosenDeadline: bigint
}

interface UploadError {
  message: string
}

interface UploadedMetadata {
  metadataUri: string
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

  const selectImageFile = (file: File | null) => {
    if (file !== null && file.size > MAX_COVER_BYTES) {
      setImageFile(null)
      setMessage('Cover images must be 5 MiB or smaller.')
      return
    }
    setMessage(null)
    setImageFile(file)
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
    void fetchChainTimestamp()
      .then((now) => {
        setChainNow(now)
        setDeadline(toDateTimeLocal(now + BigInt(DEFAULT_DURATION_DAYS * SECONDS_PER_DAY)))
      })
      .catch(() => {
        setMessage('Could not read the chain time. Reload the page and try again.')
      })
  }, [])

  useEffect(() => {
    const pending = loadPendingRegistration()
    setUnregistered(pending !== null && pending.creator === activeAddress ? { appId: pending.appId } : null)
  }, [activeAddress])

  const chosenDeadlinePreview = parseDeadline(deadline)
  const deadlinePreview = chosenDeadlinePreview === undefined ? undefined : formatDeadline(chosenDeadlinePreview)
  const minDeadline =
    chainNow === null ? undefined : toDateTimeLocal(chainNow + BigInt(MIN_DURATION_DAYS * SECONDS_PER_DAY + DEADLINE_BUFFER_SECONDS))
  const maxDeadline = chainNow === null ? undefined : toDateTimeLocal(chainNow + BigInt(MAX_DURATION_DAYS * SECONDS_PER_DAY))

  const handleCreateError = (error: unknown, fallback?: string) => {
    logError('create', error)
    const kind = classifyChainError(error).type
    if (kind === 'session') {
      if (activeWallet) {
        void disconnectQuietly(activeWallet)
        setMessage('Wallet session expired. Connect your wallet again to continue.')
      } else {
        setMessage('Wallet session expired. Disconnect and reconnect your wallet, then try again.')
      }
    } else {
      setMessage(fallback ?? errorMessage(error, 'create'))
    }
  }

  const validateForm = async (): Promise<ValidatedForm | ValidationError> => {
    if (new TextEncoder().encode(title).length > MAX_TITLE_BYTES) {
      return { message: `Title must be ${String(MAX_TITLE_BYTES)} bytes or fewer.` }
    }
    const goalMicroAlgos = parseAlgoToMicroAlgos(goal)
    if (goalMicroAlgos <= 0n) return { message: 'Goal must be greater than zero.' }
    if (goalMicroAlgos > MAX_GOAL_MICRO_ALGOS) return { message: 'Goal must be 10 billion ALGO or less.' }
    const now = await fetchChainTimestamp()
    const chosenDeadline = parseDeadline(deadline) ?? now + BigInt(DEFAULT_DURATION_DAYS * SECONDS_PER_DAY)
    if (deadline === '') setDeadline(toDateTimeLocal(chosenDeadline))
    const earliestDeadline = now + BigInt(MIN_DURATION_DAYS * SECONDS_PER_DAY + DEADLINE_BUFFER_SECONDS)
    const latestDeadline = now + BigInt(MAX_DURATION_DAYS * SECONDS_PER_DAY)
    if (chosenDeadline < earliestDeadline) return { message: 'End date must be at least 1 day from now.' }
    if (chosenDeadline > latestDeadline) return { message: `End date must be ${String(MAX_DURATION_DAYS)} days or less from now.` }
    return { goalMicroAlgos, chosenDeadline }
  }

  const uploadAttachments = async (address: string, cover: File): Promise<UploadedMetadata | UploadError> => {
    try {
      const sign = adaptSignData(signData)
      const signTxn = adaptSignTransaction(signTransactions)
      const baseUrl = backendUrl()
      const chainId = activeNetworkConfig.caipChainId
      const coverUri = await uploadCover({ baseUrl, address, chainId, sign, signTxn, file: cover })
      const metadataUri = await uploadMetadata({
        baseUrl,
        address,
        chainId,
        sign,
        signTxn,
        name: title.trim(),
        description: description.trim(),
        image: coverUri,
        category,
      })
      if (new TextEncoder().encode(metadataUri).length > MAX_METADATA_URI_BYTES) {
        return { message: `Metadata URI must be ${String(MAX_METADATA_URI_BYTES)} bytes or fewer.` }
      }
      return { metadataUri }
    } catch (error) {
      /* v8 ignore next - upload helpers throw Error; the String fallback is defensive. */
      return { message: error instanceof Error ? error.message : String(error) }
    }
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
      await ensureLiveSessionFor(getWalletManager(), activeWallet)
      const validated = await validateForm()
      if ('message' in validated) {
        setMessage(validated.message)
        return
      }
      const uploaded = await uploadAttachments(activeAddress, imageFile)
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
      if (!result.registered) {
        logError('create-register', result.registerError ?? 'registration failed')
        savePendingRegistration({ appId: result.appId, creator: activeAddress })
        setUnregistered({ appId: result.appId })
        setMessage(registrationFailureMessage(result.registerError))
        return
      }
      clearPendingRegistration()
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
      clearPendingRegistration()
      setUnregistered(null)
      onCreated(unregistered.appId)
    } catch (error) {
      handleCreateError(error, retryRegistrationMessage(unregistered.appId, error))
    } finally {
      setBusy(false)
    }
  }

  const handleDismissRegistration = () => {
    clearPendingRegistration()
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
    setDeadline,
    busy,
    message,
    unregistered,
    canSubmit,
    deadlinePreview,
    minDeadline,
    maxDeadline,
    handleSubmit,
    handleRetryRegistration,
    handleDismissRegistration,
  }
}

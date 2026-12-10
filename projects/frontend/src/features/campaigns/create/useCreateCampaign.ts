import { SECONDS_PER_DAY } from '@kasakame/constants'
import { useNetwork, useWallet } from '@txnlab/use-wallet-react'
import { useEffect, useRef, useState } from 'react'
import { fetchChainTimestamp } from '../../../lib/algorand'
import { formatDeadline, toDateTimeLocal } from '../../../lib/format'
import { logError } from '../../../lib/log'
import { ensureLiveSessionFor } from '../../../lib/session'
import { createCampaign, deleteCampaign, registerCampaign } from '../../../lib/transaction'
import { disconnectQuietly, getWalletManager } from '../../../lib/wallets'
import { appIdFromEnv } from '../../../utils/network/getAlgoClientConfigs'
import { createFailure, REGISTRATION_FAILURE_COPY, RETRY_FAILURE_COPY } from './failure'
import type { PendingRegistrationScope } from './pendingRegistration'
import { clearPendingRegistration, loadPendingRegistration, savePendingRegistration } from './pendingRegistration'
import { uploadAttachments } from './upload'
import {
  DEADLINE_BUFFER_SECONDS,
  DEFAULT_DURATION_DAYS,
  MAX_DURATION_DAYS,
  MIN_DURATION_DAYS,
  parseDeadline,
  validateCreate,
} from './validation'

// Matches the backend upload body cap.
export const MAX_COVER_BYTES = 5_242_880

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

/**
 * Scope one pending registration to the current network, registry, and creator.
 *
 * @param network CAIP-2 network id, or undefined when the wallet has none.
 * @param address Creator address.
 * @returns The storage scope.
 */
function scopeFor(network: string | undefined, address: string): PendingRegistrationScope {
  return { network: network ?? '', registryAppId: appIdFromEnv('VITE_REGISTRY_APP_ID'), address }
}

/** A created campaign whose setup step did not finish. */
export interface PendingSetup {
  appId: bigint
}

type CreateBusyAction = 'create' | 'retry' | 'delete'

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
  busyAction: CreateBusyAction | null
  message: string | null
  pendingSetup: PendingSetup | null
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
  const [busyAction, setBusyAction] = useState<CreateBusyAction | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [pendingSetup, setPendingSetup] = useState<PendingSetup | null>(null)
  const deadlineEdited = useRef(false)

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
    busyAction === null &&
    pendingSetup === null &&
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
    setPendingSetup(activeAddress === null ? null : loadPendingRegistration(scopeFor(activeNetworkConfig.caipChainId, activeAddress)))
  }, [activeAddress, activeNetworkConfig.caipChainId])

  const chosenDeadlinePreview = parseDeadline(deadline)
  const deadlinePreview = chosenDeadlinePreview === undefined ? undefined : formatDeadline(chosenDeadlinePreview)
  const minDeadline =
    chainNow === null ? undefined : toDateTimeLocal(chainNow + BigInt(MIN_DURATION_DAYS * SECONDS_PER_DAY + DEADLINE_BUFFER_SECONDS))
  const maxDeadline = chainNow === null ? undefined : toDateTimeLocal(chainNow + BigInt(MAX_DURATION_DAYS * SECONDS_PER_DAY))

  const runCreateAction = async (
    key: CreateBusyAction,
    action: () => Promise<void>,
    fallback?: (error: unknown) => string,
  ): Promise<void> => {
    setBusyAction(key)
    setMessage(null)
    try {
      await action()
    } catch (error) {
      const failure = createFailure(error, Boolean(activeWallet), fallback?.(error))
      if (failure.disconnect && activeWallet) void disconnectQuietly(activeWallet)
      setMessage(failure.message)
    } finally {
      setBusyAction(null)
    }
  }

  const handleSubmit = async () => {
    // Defensive: the submit button is disabled while disconnected, so this is unreachable in the UI.
    /* v8 ignore next */
    if (!activeAddress) return
    // Defensive: canSubmit requires a cover and description, so this is unreachable in the UI.
    /* v8 ignore next */
    if (imageFile === null || description.trim() === '') return

    await runCreateAction('create', async () => {
      const validated = await validateCreate({ title, description, goal, deadline, address: activeAddress })
      if ('message' in validated) {
        setMessage(validated.message)
        return
      }
      // Keep the deadline visible when the chain-time load failed and the user submitted the fallback.
      if (deadline === '') setDeadline(toDateTimeLocal(validated.chosenDeadline))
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
        savePendingRegistration(scopeFor(activeNetworkConfig.caipChainId, activeAddress), result.appId)
        setPendingSetup({ appId: result.appId })
        setMessage(REGISTRATION_FAILURE_COPY)
        return
      }
      clearPendingRegistration(scopeFor(activeNetworkConfig.caipChainId, activeAddress))
      onCreated(result.appId)
    })
  }

  const handleRetryRegistration = async () => {
    /* v8 ignore next -- the retry button only renders with a pending app id and a live signer */
    if (!pendingSetup || !activeAddress) return
    const { appId } = pendingSetup
    await runCreateAction(
      'retry',
      async () => {
        await ensureLiveSessionFor(getWalletManager(), activeWallet)
        await registerCampaign(appId, { address: activeAddress, signer: transactionSigner })
        clearPendingRegistration(scopeFor(activeNetworkConfig.caipChainId, activeAddress))
        setPendingSetup(null)
        onCreated(appId)
      },
      () => RETRY_FAILURE_COPY,
    )
  }

  // Delete recovery: a campaign whose registration cannot succeed still holds the creator's ALGO.
  const handleDeleteUnregistered = async () => {
    /* v8 ignore next -- the delete button only renders with a pending app id and a live signer */
    if (!pendingSetup || !activeAddress) return
    await runCreateAction(
      'delete',
      async () => {
        await ensureLiveSessionFor(getWalletManager(), activeWallet)
        await deleteCampaign(pendingSetup.appId, { address: activeAddress, signer: transactionSigner })
        clearPendingRegistration(scopeFor(activeNetworkConfig.caipChainId, activeAddress))
        setPendingSetup(null)
        setMessage('Campaign deleted. The locked ALGO returns to your wallet.')
      },
      () => 'Could not delete the campaign. Please try again.',
    )
  }

  const handleDismissRegistration = () => {
    /* v8 ignore next -- the dismiss button only renders for a connected wallet */
    if (activeAddress === null) return
    clearPendingRegistration(scopeFor(activeNetworkConfig.caipChainId, activeAddress))
    setPendingSetup(null)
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
    busy: busyAction !== null,
    busyAction,
    message,
    pendingSetup,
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

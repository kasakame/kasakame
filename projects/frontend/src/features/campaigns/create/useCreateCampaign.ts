import { SECONDS_PER_DAY } from '@kasakame/constants'
import { useNetwork, useWallet } from '@txnlab/use-wallet-react'
import { useEffect, useState } from 'react'
import { fetchChainTimestamp } from '../../../lib/algorand'
import { syncCatalogCampaign } from '../../../lib/backend'
import { toDateTimeLocal } from '../../../lib/format'
import { logError } from '../../../lib/log'
import { ensureLiveSessionFor } from '../../../lib/session'
import type { CreateCampaignOptions, CreateCampaignResult, WalletSession } from '../../../lib/transaction'
import { createCampaign, deleteCampaign, registerCampaign } from '../../../lib/transaction'
import { disconnectQuietly, loadWalletManager } from '../../../lib/wallets'
import { appIdFromEnv } from '../../../utils/network/getAlgoClientConfigs'
import { createFailure, REGISTRATION_FAILURE_COPY, RETRY_FAILURE_COPY } from './failure'
import { createFormView } from './formView'
import type { PendingRegistration, PendingRegistrationScope } from './pendingRegistration'
import { clearPendingRegistration, loadPendingRegistration, savePendingRegistration } from './pendingRegistration'
import { uploadAttachments } from './upload'
import type { CreateFieldsState } from './useCreateFields'
import { useCreateFields } from './useCreateFields'
import type { ValidatedCreate } from './validation'
import { DEFAULT_DURATION_DAYS, validateCreate } from './validation'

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

interface FormMessage {
  text: string
  tone: 'alert' | 'status'
}

function messageEntry(text: string | null, tone: FormMessage['tone']): FormMessage | null {
  return text === null ? null : { text, tone }
}

function messageFields(state: FormMessage | null): { message: string | null; messageTone: FormMessage['tone'] } {
  return { message: state?.text ?? null, messageTone: state?.tone ?? 'alert' }
}

type CreateBusyAction = 'create' | 'retry' | 'delete'

interface CreateContext {
  session: WalletSession
  title: string
  metadataUri: string
  validated: ValidatedCreate
}

async function submitCreate({ session, title, metadataUri, validated }: CreateContext): Promise<CreateCampaignResult> {
  const options: CreateCampaignOptions = {}
  if (validated.startsAtSeconds !== undefined) options.startsAtSeconds = validated.startsAtSeconds
  if (validated.hardCapMicroAlgos !== undefined) options.hardCapMicroAlgos = validated.hardCapMicroAlgos
  if (Object.keys(options).length === 0) {
    return createCampaign(session, title, metadataUri, validated.goalMicroAlgos, validated.chosenDeadline)
  }
  return createCampaign(session, title, metadataUri, validated.goalMicroAlgos, validated.chosenDeadline, options)
}

export interface CreateCampaignState extends CreateFieldsState {
  busy: boolean
  busyAction: CreateBusyAction | null
  message: string | null
  messageTone: 'alert' | 'status'
  pendingSetup: PendingRegistration | null
  deadlinePreview: string | undefined
  deadlineRange: string
  startsAtPreview: string | undefined
  minStartsAt: string | undefined
  maxStartsAt: string | undefined
  minDeadline: string | undefined
  maxDeadline: string | undefined
  handleSubmit: () => Promise<void>
  handleRetryRegistration: () => Promise<void>
  handleDeletePendingCampaign: () => Promise<void>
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
  const { state, setDefaultDeadline, setFieldErrors, requiredErrors } = useCreateFields()
  const { title, imageFile, description, category, goal, hardCap, startsAt, deadline, fieldErrors } = state
  const [chainNow, setChainNow] = useState<bigint | null>(null)
  const [busyAction, setBusyAction] = useState<CreateBusyAction | null>(null)
  const [messageState, setMessageState] = useState<FormMessage | null>(null)
  const [pendingSetup, setPendingSetup] = useState<PendingRegistration | null>(null)

  const showError = (text: string | null): void => {
    setMessageState(messageEntry(text, 'alert'))
  }
  const showStatus = (text: string): void => {
    setMessageState(messageEntry(text, 'status'))
  }

  useEffect(() => {
    let cancelled = false
    void fetchChainTimestamp()
      .then((now) => {
        if (cancelled) return
        setChainNow(now)
        // Keep a deadline the user already typed; the chain time only sets the default.
        setDefaultDeadline(toDateTimeLocal(now + BigInt(DEFAULT_DURATION_DAYS * SECONDS_PER_DAY)))
      })
      .catch((error: unknown) => {
        if (cancelled) return
        logError('create-chain-time', error)
        showError('Could not read the chain time. Reload the page and try again.')
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    setPendingSetup(activeAddress === null ? null : loadPendingRegistration(scopeFor(activeNetworkConfig.caipChainId, activeAddress)))
  }, [activeAddress, activeNetworkConfig.caipChainId])

  const formView = createFormView(chainNow, startsAt, deadline)

  const runCreateAction = async (key: CreateBusyAction, action: () => Promise<void>, fallback?: string): Promise<void> => {
    setBusyAction(key)
    showError(null)
    try {
      await action()
    } catch (error) {
      const failure = createFailure(error, Boolean(activeWallet), fallback)
      if (failure.disconnect && activeWallet) void disconnectQuietly(activeWallet)
      showError(failure.message)
    } finally {
      setBusyAction(null)
    }
  }

  const handleSubmit = async () => {
    const missing = requiredErrors()
    if (imageFile === null && fieldErrors.cover !== undefined) missing.cover = fieldErrors.cover
    if (Object.keys(missing).length > 0) {
      setFieldErrors({ ...fieldErrors, ...missing })
      showError(null)
      return
    }
    const canSign = Boolean(activeAddress && transactionSigner)
    if (!activeAddress || !canSign) {
      showError('Connect your wallet to create a campaign.')
      return
    }
    /* v8 ignore next -- requiredFieldErrors rejects a null cover before this point. */
    if (imageFile === null) return
    setFieldErrors({})
    await runCreateAction('create', async () => {
      const validated = await validateCreate({ title, description, goal, deadline, startsAt, hardCap, address: activeAddress })
      if ('message' in validated) {
        if (validated.field !== undefined) {
          setFieldErrors({ [validated.field]: validated.message })
          return
        }
        showError(validated.message)
        return
      }
      await ensureLiveSessionFor(await loadWalletManager(), activeWallet)
      const uploaded = await uploadAttachments({
        address: activeAddress,
        chainId: activeNetworkConfig.caipChainId,
        signData,
        signTransactions,
        title,
        description,
        category,
        file: imageFile,
        onFallback: showError,
      })
      if ('message' in uploaded) {
        showError(uploaded.message)
        return
      }
      const result = await submitCreate({
        session: { address: activeAddress, signer: transactionSigner },
        title: title.trim(),
        metadataUri: uploaded.metadataUri.trim(),
        validated,
      })
      if (!result.registration.ok) {
        logError('create-register', result.registration.error)
        savePendingRegistration(scopeFor(activeNetworkConfig.caipChainId, activeAddress), result.appId)
        setPendingSetup({ appId: result.appId })
        showError(REGISTRATION_FAILURE_COPY)
        return
      }
      void syncCatalogCampaign(result.appId)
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
        await ensureLiveSessionFor(await loadWalletManager(), activeWallet)
        await registerCampaign(appId, { address: activeAddress, signer: transactionSigner })
        void syncCatalogCampaign(appId)
        clearPendingRegistration(scopeFor(activeNetworkConfig.caipChainId, activeAddress))
        setPendingSetup(null)
        onCreated(appId)
      },
      RETRY_FAILURE_COPY,
    )
  }

  // Delete recovery: a campaign whose registration cannot succeed still holds the creator's ALGO.
  const handleDeletePendingCampaign = async () => {
    /* v8 ignore next -- the delete button only renders with a pending app id and a live signer */
    if (!pendingSetup || !activeAddress) return
    await runCreateAction(
      'delete',
      async () => {
        await ensureLiveSessionFor(await loadWalletManager(), activeWallet)
        await deleteCampaign(pendingSetup.appId, { address: activeAddress, signer: transactionSigner })
        void syncCatalogCampaign(pendingSetup.appId)
        clearPendingRegistration(scopeFor(activeNetworkConfig.caipChainId, activeAddress))
        setPendingSetup(null)
        showStatus('Campaign deleted. The locked ALGO returns to your wallet.')
      },
      'Could not delete the campaign. Please try again.',
    )
  }

  const handleDismissRegistration = () => {
    /* v8 ignore next -- the dismiss button only renders for a connected wallet */
    if (activeAddress === null) return
    clearPendingRegistration(scopeFor(activeNetworkConfig.caipChainId, activeAddress))
    setPendingSetup(null)
  }

  return {
    ...state,
    busy: busyAction !== null,
    busyAction,
    ...messageFields(messageState),
    pendingSetup,
    ...formView,
    handleSubmit,
    handleRetryRegistration,
    handleDeletePendingCampaign,
    handleDismissRegistration,
  }
}

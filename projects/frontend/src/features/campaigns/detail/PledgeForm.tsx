import { MAX_PLEDGE_MICRO_ALGOS, MIN_PLEDGE_MICRO_ALGOS, PLEDGE_FEE_HEADROOM_MICRO_ALGOS } from '@kasakame/constants'
import { classifyError } from '@kasakame/sdk'
import { useWallet } from '@txnlab/use-wallet-react'
import { useState } from 'react'
import { syncCatalogCampaign } from '../../../lib/backend'
import type { CampaignViewModel } from '../../../lib/campaign'
import { errorMessage, sessionRecovery, VALIDATION_COPY } from '../../../lib/errors'
import { formatAlgo, formatCountdown, formatDeadline } from '../../../lib/format'
import { logError } from '../../../lib/log'
import { ensureLiveSessionFor } from '../../../lib/session'
import type { WriteConfirmation } from '../../../lib/transaction'
import { pledge } from '../../../lib/transaction'
import { disconnectQuietly, loadWalletManager } from '../../../lib/wallets'
import { validateAmount } from '../shared/amount'
import { campaignCapacity, campaignCapReached, campaignScheduledStart } from '../shared/campaignState'
import { messageToneClass } from '../shared/messageTone'
import ConfirmationLine from './ConfirmationLine'
import { FINAL_DAY_GOAL_PROTECTION_COPY } from './finalDayProtection'

interface PledgeFormProps {
  /** Connected wallet address; the parent renders the form only when connected. */
  address: string
  campaign: CampaignViewModel
  nowSeconds: bigint
  /** Called after a successful pledge so the parent can refresh its state. */
  onPledged: () => void
}

function pledgeBlockedMessage(scheduledStartsAt: bigint | undefined, capReached: boolean, nowSeconds: bigint): string | null {
  if (scheduledStartsAt !== undefined) {
    return `Pledging opens on ${formatDeadline(scheduledStartsAt)} (in ${formatCountdown(scheduledStartsAt, nowSeconds)}).`
  }
  if (capReached) return VALIDATION_COPY.maxGoalReached
  return null
}

function pledgeLimit(remainingCapacityMicroAlgos: bigint | undefined): { maxMicroAlgos: bigint; maxMessage: string } {
  if (remainingCapacityMicroAlgos === undefined || remainingCapacityMicroAlgos >= MAX_PLEDGE_MICRO_ALGOS) {
    return { maxMicroAlgos: MAX_PLEDGE_MICRO_ALGOS, maxMessage: VALIDATION_COPY.pledgeTooLarge }
  }
  return {
    maxMicroAlgos: remainingCapacityMicroAlgos,
    maxMessage: `Pledge must be at most the remaining capacity of ${formatAlgo(remainingCapacityMicroAlgos)} ALGO.`,
  }
}

interface PledgeGuidance {
  blockedMessage: string | null
  remainingNotice: string | null
  guidanceId: 'pledge-guidance' | undefined
  maxMicroAlgos: bigint
  maxMessage: string
}

function pledgeGuidance(campaign: CampaignViewModel, nowSeconds: bigint): PledgeGuidance {
  const scheduledStartsAt = campaignScheduledStart(campaign, nowSeconds)
  const remainingCapacityMicroAlgos = campaignCapacity(campaign)?.remainingCapacityMicroAlgos
  const blockedMessage = pledgeBlockedMessage(scheduledStartsAt, campaignCapReached(campaign), nowSeconds)
  const remainingNotice =
    remainingCapacityMicroAlgos !== undefined && remainingCapacityMicroAlgos > 0n
      ? `Remaining capacity: ${formatAlgo(remainingCapacityMicroAlgos)} ALGO`
      : null
  const hasGuidance = blockedMessage !== null || remainingNotice !== null
  return {
    blockedMessage,
    remainingNotice,
    guidanceId: hasGuidance ? 'pledge-guidance' : undefined,
    ...pledgeLimit(remainingCapacityMicroAlgos),
  }
}

function canSubmitPledge(blockedMessage: string | null, amount: string, busy: boolean, hasSigner: boolean): boolean {
  return blockedMessage === null && amount.trim() !== '' && !busy && hasSigner
}

const PledgeForm = ({ address, campaign, nowSeconds, onPledged }: PledgeFormProps) => {
  const { activeWallet, transactionSigner } = useWallet()
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [invalid, setInvalid] = useState(false)
  const [confirmation, setConfirmation] = useState<WriteConfirmation | null>(null)
  const { id: appId } = campaign
  const {
    blockedMessage,
    remainingNotice,
    guidanceId,
    maxMicroAlgos: maxPledgeMicroAlgos,
    maxMessage: maxPledgeMessage,
  } = pledgeGuidance(campaign, nowSeconds)
  const canSubmit = canSubmitPledge(blockedMessage, amount, busy, Boolean(transactionSigner))
  const errorAlert = message !== null && confirmation === null
  const messageRole = errorAlert ? 'alert' : 'status'
  const describedBy = [guidanceId, 'pledge-minimum', errorAlert ? 'pledge-message' : undefined]
    .filter((id): id is string => id !== undefined)
    .join(' ')

  const handleSubmit = async () => {
    if (blockedMessage !== null) return
    setBusy(true)
    setMessage(null)
    setInvalid(false)
    setConfirmation(null)
    try {
      const microAlgos = await validateAmount(amount, address, {
        min: MIN_PLEDGE_MICRO_ALGOS,
        minMessage: VALIDATION_COPY.pledgeBelowMinimum,
        max: maxPledgeMicroAlgos,
        maxMessage: maxPledgeMessage,
        invalidMessage: 'Enter a valid amount in ALGO with up to 6 decimals.',
        requiredBalance: (value) => value + PLEDGE_FEE_HEADROOM_MICRO_ALGOS,
        shortfall: (required) => `Your wallet needs at least ${formatAlgo(required)} ALGO to cover this pledge and its fees.`,
      })
      if (typeof microAlgos !== 'bigint') {
        setMessage(microAlgos.message)
        setInvalid(microAlgos.invalid)
        return
      }
      await ensureLiveSessionFor(await loadWalletManager(), activeWallet)
      const result = await pledge(appId, { address, signer: transactionSigner }, microAlgos)
      void syncCatalogCampaign(appId)
      setAmount('')
      setMessage('Pledge sent!')
      setConfirmation(result)
      onPledged()
    } catch (error) {
      logError('pledge', error)
      const kind = classifyError(error).type
      if (kind === 'session') {
        const recovery = sessionRecovery(Boolean(activeWallet))
        if (recovery.disconnect) void disconnectQuietly(activeWallet)
        setMessage(recovery.message)
      } else {
        setMessage(errorMessage(error, 'pledge'))
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      aria-labelledby="pledge-form-title"
      className="mt-5 border-t border-line pt-5"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void handleSubmit()
      }}
    >
      <h2 id="pledge-form-title" className="m-0 mb-3 text-lg">
        Back this campaign
      </h2>
      {guidanceId !== undefined && (
        <div id={guidanceId} className="mb-3 rounded-md border border-line bg-mist p-3 text-sm text-muted">
          {blockedMessage !== null && <p className="m-0">{blockedMessage}</p>}
          {remainingNotice !== null && <p className="m-0">{remainingNotice}</p>}
        </div>
      )}
      <label htmlFor="pledge-amount" className="mb-1 block text-sm text-muted">
        Amount (ALGO)
      </label>
      <input
        id="pledge-amount"
        name="amount"
        type="text"
        inputMode="decimal"
        autoComplete="off"
        placeholder="e.g. 5 ALGO…"
        value={amount}
        disabled={blockedMessage !== null}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={describedBy}
        onChange={(e) => {
          setAmount(e.target.value)
          if (invalid) {
            setMessage(null)
            setInvalid(false)
          }
        }}
        className="mb-1 w-full rounded-md border border-control bg-card px-3 py-2 disabled:cursor-not-allowed disabled:opacity-50"
      />
      <p id="pledge-minimum" className="mt-0 mb-3 text-xs text-muted">
        Minimum {formatAlgo(MIN_PLEDGE_MICRO_ALGOS)} ALGO.
      </p>
      <button
        type="submit"
        className="cursor-pointer rounded-md border border-teal bg-teal px-4 py-2 text-sm text-white hover:border-teal-dark hover:bg-teal-dark disabled:cursor-not-allowed disabled:opacity-50"
        disabled={!canSubmit}
        aria-describedby={guidanceId}
      >
        {busy ? 'Sending…' : 'Pledge'}
      </button>
      <p className="text-sm text-muted">
        Network fee ≈0.004–0.010 ALGO, depending on campaign size. Refunds stay open after failure - no opt-ins needed.
      </p>
      <p className="text-sm text-muted">{FINAL_DAY_GOAL_PROTECTION_COPY}</p>
      {message && (
        <p id="pledge-message" role={messageRole} className={`mt-3 mb-0 text-sm ${messageToneClass(messageRole)}`}>
          {message}
        </p>
      )}
      <ConfirmationLine confirmation={confirmation} />
    </form>
  )
}

export default PledgeForm

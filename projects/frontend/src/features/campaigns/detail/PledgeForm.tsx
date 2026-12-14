import { MAX_PLEDGE_MICRO_ALGOS, MIN_PLEDGE_MICRO_ALGOS, PLEDGE_FEE_HEADROOM_MICRO_ALGOS } from '@kasakame/constants'
import { classifyError } from '@kasakame/sdk'
import { useWallet } from '@txnlab/use-wallet-react'
import { useState } from 'react'
import { errorMessage, sessionRecovery, VALIDATION_COPY } from '../../../lib/errors'
import { formatAlgo } from '../../../lib/format'
import { logError } from '../../../lib/log'
import { ensureLiveSessionFor } from '../../../lib/session'
import type { WriteConfirmation } from '../../../lib/transaction'
import { pledge } from '../../../lib/transaction'
import { disconnectQuietly, loadWalletManager } from '../../../lib/wallets'
import { validateAmount } from '../shared/amount'
import ConfirmationLine from './ConfirmationLine'

interface PledgeFormProps {
  appId: bigint
  /** Connected wallet address; the parent renders the form only when connected. */
  address: string
  /** Called after a successful pledge so the parent can refresh its state. */
  onPledged: () => void
}

const PledgeForm = ({ appId, address, onPledged }: PledgeFormProps) => {
  const { activeWallet, transactionSigner } = useWallet()
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [confirmation, setConfirmation] = useState<WriteConfirmation | null>(null)

  const canSubmit = amount.trim() !== '' && !busy && Boolean(transactionSigner)

  const handleSubmit = async () => {
    setBusy(true)
    setMessage(null)
    setConfirmation(null)
    try {
      const microAlgos = await validateAmount(amount, address, {
        min: MIN_PLEDGE_MICRO_ALGOS,
        minMessage: VALIDATION_COPY.pledgeBelowMinimum,
        max: MAX_PLEDGE_MICRO_ALGOS,
        maxMessage: VALIDATION_COPY.pledgeTooLarge,
        invalidMessage: 'Enter a valid amount in ALGO with up to 6 decimals.',
        requiredBalance: (value) => value + PLEDGE_FEE_HEADROOM_MICRO_ALGOS,
        shortfall: (required) => `Your wallet needs at least ${formatAlgo(required)} ALGO to cover this pledge and its fees.`,
      })
      if (typeof microAlgos !== 'bigint') {
        setMessage(microAlgos.message)
        return
      }
      await ensureLiveSessionFor(await loadWalletManager(), activeWallet)
      const result = await pledge(appId, { address, signer: transactionSigner }, microAlgos)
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
    <div className="mt-5 border-t border-line pt-5">
      <h3 className="m-0 mb-3 text-lg">Back this campaign</h3>
      <input
        type="text"
        inputMode="decimal"
        placeholder="Amount in ALGO"
        value={amount}
        onChange={(e) => {
          setAmount(e.target.value)
        }}
        className="mb-3 w-full rounded-md border border-line px-3 py-2 focus:border-teal focus:outline-none"
      />
      <button
        type="button"
        className="cursor-pointer rounded-md border border-teal bg-teal px-4 py-2 text-sm text-white hover:border-teal-dark hover:bg-teal-dark disabled:cursor-not-allowed disabled:opacity-50"
        disabled={!canSubmit}
        onClick={() => void handleSubmit()}
      >
        {busy ? 'Sending…' : 'Pledge'}
      </button>
      <p className="text-sm text-muted">
        Network fee ≈0.004–0.010 ALGO, depending on campaign size. Refunds stay open after failure - no opt-ins needed.
      </p>
      {message && <p className="mt-3 mb-0 text-sm text-muted">{message}</p>}
      <ConfirmationLine confirmation={confirmation} />
    </div>
  )
}

export default PledgeForm

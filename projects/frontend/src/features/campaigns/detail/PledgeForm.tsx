import { MAX_PLEDGE_MICRO_ALGOS, MIN_PLEDGE_MICRO_ALGOS, PLEDGE_FEE_HEADROOM_MICRO_ALGOS } from '@kasakame/constants'
import { classifyError } from '@kasakame/sdk'
import { useWallet } from '@txnlab/use-wallet-react'
import { useState } from 'react'
import { fetchAccountBalance } from '../../../lib/algorand'
import type { Result } from '../../../lib/errors'
import { errorMessage, VALIDATION_COPY } from '../../../lib/errors'
import { explorerTxUrl } from '../../../lib/explorer'
import { formatAlgo, parseAlgoToMicroAlgos } from '../../../lib/format'
import { logError } from '../../../lib/log'
import { ensureLiveSessionFor } from '../../../lib/session'
import type { WriteConfirmation } from '../../../lib/transaction'
import { pledge } from '../../../lib/transaction'
import { disconnectQuietly, getWalletManager } from '../../../lib/wallets'

interface ValidatedPledge {
  microAlgos: bigint
}

/**
 * Validate a pledge against the contract bounds and the wallet balance including the fee ceiling.
 *
 * @param amount User-entered ALGO amount.
 * @param address Wallet address.
 * @returns The amount in microAlgos, or the user-facing failure.
 */
async function validatePledge(amount: string, address: string): Promise<Result<ValidatedPledge>> {
  let microAlgos: bigint
  try {
    microAlgos = parseAlgoToMicroAlgos(amount)
  } catch {
    return { message: 'Enter a valid amount in ALGO with up to 6 decimals.' }
  }
  if (microAlgos < MIN_PLEDGE_MICRO_ALGOS) return { message: VALIDATION_COPY.pledgeBelowMinimum }
  if (microAlgos > MAX_PLEDGE_MICRO_ALGOS) return { message: VALIDATION_COPY.pledgeTooLarge }
  let balance: bigint
  try {
    balance = await fetchAccountBalance(address)
  } catch {
    return { message: 'Could not read your wallet balance. Check your connection and try again.' }
  }
  if (balance < microAlgos + PLEDGE_FEE_HEADROOM_MICRO_ALGOS) {
    return {
      message: `Your wallet needs at least ${formatAlgo(microAlgos + PLEDGE_FEE_HEADROOM_MICRO_ALGOS)} ALGO to cover this pledge and its fees.`,
    }
  }
  return { microAlgos }
}

interface PledgeFormProps {
  appId: bigint
  /** Called after a successful pledge so the parent can refresh its state. */
  onPledged: () => void
}

const PledgeForm = ({ appId, onPledged }: PledgeFormProps) => {
  const { activeAddress, activeWallet, transactionSigner } = useWallet()
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [confirmation, setConfirmation] = useState<WriteConfirmation | null>(null)

  const canSubmit = amount.trim() !== '' && !busy && Boolean(activeAddress && transactionSigner)
  const txId = confirmation?.txIds[0]
  const round = confirmation?.confirmedRound

  const handleSubmit = async () => {
    // Defensive: the submit button is disabled while disconnected, so this is unreachable in the UI.
    /* v8 ignore next */
    if (!activeAddress) return

    setBusy(true)
    setMessage(null)
    setConfirmation(null)
    try {
      const validated = await validatePledge(amount, activeAddress)
      if ('message' in validated) {
        setMessage(validated.message)
        return
      }
      await ensureLiveSessionFor(getWalletManager(), activeWallet)
      const result = await pledge(appId, { address: activeAddress, signer: transactionSigner }, validated.microAlgos)
      setAmount('')
      setMessage('Pledge sent!')
      setConfirmation(result)
      onPledged()
    } catch (error) {
      logError('pledge', error)
      const kind = classifyError(error).type
      if (kind === 'session') {
        if (activeWallet) {
          void disconnectQuietly(activeWallet)
          setMessage('Wallet session expired. Connect your wallet again to continue.')
        } else {
          setMessage('Wallet session expired. Disconnect and reconnect your wallet, then try again.')
        }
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
      {!activeAddress && <p className="mb-3 text-sm text-muted">Connect your wallet to pledge.</p>}
      <p className="text-sm text-muted">
        Network fee ≈0.004–0.010 ALGO, depending on campaign size. Refunds stay open after failure - no opt-ins needed.
      </p>
      {message && <p className="mt-3 mb-0 text-sm text-muted">{message}</p>}
      {txId !== undefined && (
        <p className="mt-3 mb-0 text-sm text-muted">
          Confirmed{round === undefined ? '' : ` in round ${round.toString()}`} ·{' '}
          <a className="text-teal underline" href={explorerTxUrl(txId)} target="_blank" rel="noreferrer">
            View transaction
          </a>
        </p>
      )}
    </div>
  )
}

export default PledgeForm

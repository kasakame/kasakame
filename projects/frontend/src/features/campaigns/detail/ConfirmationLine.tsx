import { explorerTxUrl } from '../../../lib/explorer'
import type { WriteConfirmation } from '../../../lib/transaction'

const ConfirmationLine = ({ confirmation }: { confirmation: WriteConfirmation | null }) => {
  const txId = confirmation?.txIds[0]
  if (confirmation === null || txId === undefined) return null
  const round = confirmation.confirmedRound
  return (
    <p role="status" className="mt-3 mb-0 text-sm text-muted">
      Confirmed{round === undefined ? '' : ` in round ${round.toString()}`} ·{' '}
      <a className="text-teal underline" href={explorerTxUrl(txId)} target="_blank" rel="noreferrer">
        View transaction
      </a>
    </p>
  )
}

export default ConfirmationLine

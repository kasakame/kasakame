import ExternalLink from '../../../components/ExternalLink'
import { explorerTxUrl } from '../../../lib/explorer'
import type { WriteConfirmation } from '../../../lib/transaction'

const ConfirmationLine = ({ confirmation }: { confirmation: WriteConfirmation | null }) => {
  const txId = confirmation?.txIds[0]
  if (confirmation === null || txId === undefined) return null
  const round = confirmation.confirmedRound
  return (
    <p role="status" className="mt-3 mb-0 text-sm text-muted">
      Confirmed{round === undefined ? '' : ` in round ${round.toString()}`} ·{' '}
      <ExternalLink className="text-teal underline" href={explorerTxUrl(txId)}>
        View transaction
      </ExternalLink>
    </p>
  )
}

export default ConfirmationLine

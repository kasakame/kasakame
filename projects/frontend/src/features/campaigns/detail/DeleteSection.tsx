import { CAMPAIGN_CREATE_CAPITAL_MICRO_ALGOS, MICRO_ALGOS_PER_ALGO } from '@kasakame/constants'
import { useState } from 'react'
import type { CampaignViewModel } from '../../../lib/campaign'
import { formatDeadline } from '../../../lib/format'
import type { WindowInfo } from './refundWindow'

const DELETE_FEE_ALGO = '≈0.005 ALGO'
const CAPITAL_DECIMALS = 2
const CREATE_CAPITAL_ALGO = (Number(CAMPAIGN_CREATE_CAPITAL_MICRO_ALGOS) / Number(MICRO_ALGOS_PER_ALGO)).toFixed(CAPITAL_DECIMALS)

interface DeleteSectionProps {
  status: CampaignViewModel['status']
  windowInfo: WindowInfo | null
  busy: boolean
  busyAction: string | null
  onDelete: () => void
}

function refundNote(status: CampaignViewModel['status'], windowInfo: WindowInfo | null): string {
  if (status !== 'failed') return ''
  const endsAt = windowInfo?.endsAt
  if (endsAt === undefined) return ' Backers can still refund from the vault until the refund window closes.'
  return ` Backers can still refund from the vault until ${formatDeadline(endsAt)}.`
}

const DeleteSection = ({ status, windowInfo, busy, busyAction, onDelete }: DeleteSectionProps) => {
  const [confirming, setConfirming] = useState(false)

  return (
    <div className="mt-5 border-t border-line pt-5">
      {confirming ? (
        <div className="rounded-md border border-danger p-3">
          <p className="m-0 mb-3 text-sm">
            Deleting returns the ~{CREATE_CAPITAL_ALGO} ALGO locked for this campaign.
            {refundNote(status, windowInfo)}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              className="cursor-pointer rounded-md border border-danger bg-danger px-4 py-2 text-sm text-white hover:brightness-90 disabled:cursor-not-allowed disabled:opacity-50"
              disabled={busy}
              onClick={() => {
                setConfirming(false)
                onDelete()
              }}
            >
              Confirm delete
            </button>
            <button
              type="button"
              className="cursor-pointer rounded-md border border-control px-4 py-2 text-sm hover:bg-mist disabled:cursor-not-allowed disabled:opacity-50"
              disabled={busy}
              onClick={() => {
                setConfirming(false)
              }}
            >
              Keep campaign
            </button>
          </div>
        </div>
      ) : (
        <>
          <button
            type="button"
            className="cursor-pointer rounded-md border border-danger bg-danger px-4 py-2 text-sm text-white hover:brightness-90 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={busy}
            onClick={() => {
              setConfirming(true)
            }}
          >
            {busy && busyAction === 'delete' ? 'Deleting…' : 'Delete campaign'}
          </button>
          <p className="text-sm text-muted">
            Returns the ~{CREATE_CAPITAL_ALGO} ALGO locked for this campaign. Network fee {DELETE_FEE_ALGO}.
          </p>
        </>
      )}
    </div>
  )
}

export default DeleteSection

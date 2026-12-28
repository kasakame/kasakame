import { formatAlgo } from '../../../lib/format'
import type { BackerLeaf } from '../../../lib/transaction'
import { FINAL_DAY_GOAL_PROTECTION_COPY } from './finalDayProtection'

const NETWORK_FEE_ALGO = '≈0.004–0.018 ALGO'

const SPEND_TEXT = {
  cancel: { busy: 'Withdrawing…', label: 'Cancel pledge', fee: 'per cancellation' },
  refund: { busy: 'Refunding…', label: 'Refund my pledge', fee: 'per refund' },
} as const

interface PledgeSpendListProps {
  leaves: BackerLeaf[]
  kind: 'cancel' | 'refund'
  busy: boolean
  busyAction: string | null
  onSpend: (leaf: BackerLeaf, kind: 'cancel' | 'refund') => void
}

const PledgeSpendList = ({ leaves, kind, busy, busyAction, onSpend }: PledgeSpendListProps) => {
  if (leaves.length === 0) return null
  const text = SPEND_TEXT[kind]
  return (
    <div className="mt-5 border-t border-line pt-5">
      <h2 className="m-0 mb-3 text-lg">Your pledges</h2>
      {/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- Safari drops list semantics when list-style is none. */}
      <ul role="list" className="m-0 list-none p-0">
        {leaves.map((leaf) => (
          <li key={leaf.position} className="flex items-center justify-between gap-2 py-2">
            <span>
              Pledge #{leaf.position.toString()}: {formatAlgo(leaf.amount)} ALGO
            </span>
            <button
              type="button"
              className="cursor-pointer rounded-md border border-teal bg-teal px-4 py-2 text-sm text-white hover:border-teal-dark hover:bg-teal-dark disabled:cursor-not-allowed disabled:opacity-50"
              disabled={busy}
              onClick={() => {
                onSpend(leaf, kind)
              }}
            >
              {busy && busyAction === `${kind}-${leaf.position.toString()}` ? text.busy : text.label}
            </button>
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted">
        Network fee {NETWORK_FEE_ALGO} {text.fee}.
      </p>
      {kind === 'cancel' && <p className="text-sm text-muted">{FINAL_DAY_GOAL_PROTECTION_COPY}</p>}
    </div>
  )
}

export default PledgeSpendList

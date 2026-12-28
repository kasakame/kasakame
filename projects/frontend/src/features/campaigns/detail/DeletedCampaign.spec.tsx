import { SECONDS_PER_DAY } from '@kasakame/constants'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { explorerAccountUrl } from '../../../lib/explorer'
import type { BackerLeaf } from '../../../lib/transaction'
import { campaignViewModel } from '../../../test/campaign'
import DeletedCampaign from './DeletedCampaign'
import type { WindowInfo } from './refundWindow'

const LEAF: BackerLeaf = { position: 3, amount: 1_000_000n, txidHex: 'aa' }
const CREATOR = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVWXYZ234'
const TRUNCATED_CREATOR = 'ABCDEF...XYZ234'
const WINDOW_INFO: WindowInfo = {
  endsAt: 2_000_000_000n,
  windowSeconds: 45n * BigInt(SECONDS_PER_DAY),
  sweepTarget: 'SWEEP',
}

describe('DeletedCampaign', () => {
  it('renders recovered metadata, the refund window, and vault refunds', async () => {
    const onSpend = vi.fn<(leaf: BackerLeaf, kind: 'cancel' | 'refund') => void>()
    const onBack = vi.fn<() => void>()
    const user = userEvent.setup()
    render(
      <DeletedCampaign
        campaign={campaignViewModel('failed', { creator: CREATOR, raisedMicroAlgos: 1_000_000n, deleted: true })}
        creatorDisplayName={null}
        title="Sunk costs"
        windowInfo={WINDOW_INFO}
        windowError={false}
        run={{
          leaves: [LEAF],
          leavesError: false,
          busy: false,
          busyAction: null,
          message: { text: 'Refund pending', tone: 'status' },
          confirmation: { txIds: ['REFUNDTX'], confirmedRound: 99n },
        }}
        onBack={onBack}
        onRetry={() => {}}
        onSpend={onSpend}
      />,
    )

    expect(screen.getByRole('heading', { level: 1, name: 'Sunk costs has been deleted' })).toBeInTheDocument()
    expect(screen.queryByText(new RegExp(CREATOR, 'u'))).not.toBeInTheDocument()
    const creatorLink = screen.getByRole('link', { name: `${TRUNCATED_CREATOR} (opens in a new tab)` })
    expect(creatorLink).toHaveAttribute('href', explorerAccountUrl(CREATOR))
    expect(screen.getByText(/Created by/u)).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Your pledges' })).toBeInTheDocument()
    expect(screen.getByText(/1 ALGO in pledges is still unrefunded/u)).toBeInTheDocument()
    expect(screen.getByText(/Refunds are open until/u)).toBeInTheDocument()
    expect(screen.getByText(/refund window: 45 days; protocol minimum: 30 days/u)).toHaveClass('wrap-break-word')
    expect(screen.getByText('Refund pending')).toHaveClass('text-muted')
    expect(screen.getByText(/Confirmed in round 99/u)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Refund my pledge' }))
    expect(onSpend).toHaveBeenCalledWith(LEAF, 'refund')

    await user.click(screen.getByRole('button', { name: /Back to campaigns/u }))
    expect(onBack).toHaveBeenCalledOnce()
  })

  it('renders a bare deleted state when history has no metadata', () => {
    render(
      <DeletedCampaign
        campaign={campaignViewModel('failed', { creator: '', raisedMicroAlgos: 0n, deleted: true })}
        creatorDisplayName={null}
        title="Campaign #42"
        windowInfo={null}
        windowError={false}
        run={{ leaves: [], leavesError: false, busy: false, busyAction: null, message: null, confirmation: null }}
        onBack={() => {}}
        onRetry={() => {}}
        onSpend={() => {}}
      />,
    )

    expect(screen.getByRole('heading', { level: 1, name: 'Campaign #42 has been deleted' })).toBeInTheDocument()
    expect(screen.queryByText(/Created by/u)).not.toBeInTheDocument()
    expect(screen.queryByText(/still unrefunded/u)).not.toBeInTheDocument()
    expect(screen.queryByText(/Refunds are open until/u)).not.toBeInTheDocument()
  })

  it('shows the leaves error with a retry action', async () => {
    const onRetry = vi.fn<() => void>()
    const user = userEvent.setup()
    render(
      <DeletedCampaign
        campaign={campaignViewModel('failed', { creator: CREATOR, raisedMicroAlgos: 0n, deleted: true })}
        creatorDisplayName={null}
        title="Sunk costs"
        windowInfo={null}
        windowError={false}
        run={{ leaves: [], leavesError: true, busy: false, busyAction: null, message: null, confirmation: null }}
        onBack={() => {}}
        onRetry={onRetry}
        onSpend={() => {}}
      />,
    )

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('Could not load your pledges.')
    expect(alert).toHaveClass('text-danger')
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it('renders action and window errors with the danger token', () => {
    render(
      <DeletedCampaign
        campaign={campaignViewModel('failed', { creator: CREATOR, raisedMicroAlgos: 0n, deleted: true })}
        creatorDisplayName={null}
        title="Sunk costs"
        windowInfo={null}
        windowError
        run={{
          leaves: [],
          leavesError: false,
          busy: false,
          busyAction: null,
          message: { text: 'Refund failed', tone: 'alert' },
          confirmation: null,
        }}
        onBack={() => {}}
        onRetry={() => {}}
        onSpend={() => {}}
      />,
    )

    expect(screen.getByText('Refund failed')).toHaveAttribute('role', 'alert')
    expect(screen.getByText('Refund failed')).toHaveClass('text-danger')
    expect(screen.getByText(/Could not load the refund window/u)).toHaveClass('text-danger')
  })

  it('uses the creator profile display name and the unsettled refund window when available', () => {
    render(
      <DeletedCampaign
        campaign={campaignViewModel('failed', { creator: CREATOR, raisedMicroAlgos: 0n, deleted: true })}
        creatorDisplayName="Alex Rivera"
        title="Sunk costs"
        windowInfo={{ windowSeconds: 730n * BigInt(SECONDS_PER_DAY), sweepTarget: 'SWEEP_TARGET' }}
        windowError={false}
        run={{ leaves: [], leavesError: false, busy: false, busyAction: null, message: null, confirmation: null }}
        onBack={() => {}}
        onRetry={() => {}}
        onSpend={() => {}}
      />,
    )

    expect(screen.getByRole('link', { name: 'Alex Rivera (opens in a new tab)' })).toHaveAttribute('href', explorerAccountUrl(CREATOR))
    expect(screen.getByText(/Refund window: 730 days from settlement \(protocol minimum: 30 days\)/u)).toBeInTheDocument()
    expect(screen.getByText(/SWEEP_TARGET/u)).toHaveClass('wrap-break-word')
  })
})

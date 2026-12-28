import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { BackerLeaf } from '../../../lib/transaction'
import PledgeSpendList from './PledgeSpendList'

const LEAF: BackerLeaf = { position: 2, amount: 400_000n, txidHex: 'bb' }

describe('PledgeSpendList', () => {
  it('renders nothing without leaves', () => {
    const { container } = render(<PledgeSpendList leaves={[]} kind="refund" busy={false} busyAction={null} onSpend={() => {}} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('calls onSpend with the refund leaf', async () => {
    const onSpend = vi.fn<(leaf: BackerLeaf, kind: 'cancel' | 'refund') => void>()
    const user = userEvent.setup()
    render(<PledgeSpendList leaves={[LEAF]} kind="refund" busy={false} busyAction={null} onSpend={onSpend} />)

    expect(screen.getByRole('heading', { level: 2, name: 'Your pledges' })).toBeInTheDocument()
    expect(screen.getByRole('list')).toBeInTheDocument()
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Refund my pledge' }))
    expect(onSpend).toHaveBeenCalledWith(LEAF, 'refund')
    expect(screen.getByText(/Network fee .* per refund/u)).toBeInTheDocument()
    expect(screen.queryByText(/In the final 24 hours/u)).not.toBeInTheDocument()
  })

  it('calls onSpend with the cancel leaf', async () => {
    const onSpend = vi.fn<(leaf: BackerLeaf, kind: 'cancel' | 'refund') => void>()
    const user = userEvent.setup()
    render(<PledgeSpendList leaves={[LEAF]} kind="cancel" busy={false} busyAction={null} onSpend={onSpend} />)

    await user.click(screen.getByRole('button', { name: 'Cancel pledge' }))
    expect(onSpend).toHaveBeenCalledWith(LEAF, 'cancel')
    expect(screen.getByText(/Network fee .* per cancellation/u)).toBeInTheDocument()
    expect(screen.getByText(/In the final 24 hours, a campaign that has reached its goal is protected/u)).toBeInTheDocument()
  })

  it('shows the busy label only for the spending leaf', () => {
    render(<PledgeSpendList leaves={[LEAF]} kind="refund" busy busyAction="refund-2" onSpend={() => {}} />)

    expect(screen.getByRole('button', { name: 'Refunding…' })).toBeDisabled()
  })

  it('keeps the idle label while another leaf is busy', () => {
    render(<PledgeSpendList leaves={[LEAF]} kind="refund" busy busyAction="refund-3" onSpend={() => {}} />)

    expect(screen.getByRole('button', { name: 'Refund my pledge' })).toBeDisabled()
  })
})

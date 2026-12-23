import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { CampaignViewModel } from '../../../lib/campaign'
import CampaignCard from './CampaignCard'

const campaign: CampaignViewModel = {
  id: 42n,
  creator: 'CREATORADDRESS',
  title: 'My first novel',
  metadataUri: 'ipfs://QmExample',
  goalMicroAlgos: 10_000_000n,
  raisedMicroAlgos: 5_000_000n,
  deadlineSeconds: BigInt(Math.floor(Date.now() / 1000) + 86_400),
  status: 'open',
  claimed: false,
  myPledgeMicroAlgos: 1_000_000n,
}

describe('CampaignCard', () => {
  it('renders campaign id, title, status, raised, goal, and pledge', () => {
    render(<CampaignCard campaign={campaign} nowSeconds={9_999_999_999n} onSelect={() => {}} />)
    expect(screen.getByRole('article', { name: 'My first novel' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'My first novel' })).toBeInTheDocument()
    expect(screen.getByText('#42')).toBeInTheDocument()
    expect(screen.getByText('open')).toBeInTheDocument()
    expect(screen.getByText('5 ALGO')).toBeInTheDocument()
    expect(screen.getByText('10 ALGO')).toBeInTheDocument()
    expect(screen.getByText(/Your pledge: 1 ALGO/u)).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Funding progress for My first novel' })).toHaveAttribute('aria-valuenow', '50')
  })

  it('marks deleted campaigns and nests deleted-section titles under the section heading', () => {
    const { rerender } = render(<CampaignCard campaign={{ ...campaign, deleted: true }} nowSeconds={9_999_999_999n} onSelect={() => {}} />)
    expect(screen.getByText('deleted')).toBeInTheDocument()
    rerender(<CampaignCard campaign={{ ...campaign, deleted: true }} nowSeconds={9_999_999_999n} onSelect={() => {}} as="h3" />)
    expect(screen.getByRole('heading', { level: 3, name: 'My first novel' })).toBeInTheDocument()
  })

  it('calls onSelect with the campaign id when clicked', async () => {
    const onSelect = vi.fn<(id: bigint) => void>()
    const user = userEvent.setup()
    render(<CampaignCard campaign={campaign} nowSeconds={9_999_999_999n} onSelect={onSelect} />)
    await user.click(screen.getByRole('button', { name: 'My first novel' }))
    expect(onSelect).toHaveBeenCalledWith(42n)
  })

  it('omits the pledge line when the viewer has not pledged', () => {
    render(<CampaignCard campaign={{ ...campaign, myPledgeMicroAlgos: undefined }} nowSeconds={9_999_999_999n} onSelect={() => {}} />)
    expect(screen.queryByText(/Your pledge/u)).not.toBeInTheDocument()
  })

  it('caps the progress bar at 100% when overfunded', () => {
    render(
      <CampaignCard
        campaign={{ ...campaign, goalMicroAlgos: 1_000_000n, raisedMicroAlgos: 5_000_000n }}
        nowSeconds={9_999_999_999n}
        onSelect={() => {}}
      />,
    )
    const fill = screen.getByTestId('progress-fill')
    expect(fill.style.width).toBe('100%')
    expect(screen.getByRole('progressbar', { name: 'Funding progress for My first novel' })).toHaveAttribute('aria-valuenow', '100')
  })

  it('renders zero progress when the goal is zero', () => {
    render(
      <CampaignCard campaign={{ ...campaign, goalMicroAlgos: 0n, raisedMicroAlgos: 0n }} nowSeconds={9_999_999_999n} onSelect={() => {}} />,
    )
    const fill = screen.getByTestId('progress-fill')
    expect(fill.style.width).toBe('0%')
    expect(screen.getByRole('progressbar', { name: 'Funding progress for My first novel' })).toHaveAttribute('aria-valuenow', '0')
  })

  it('shows a scheduled badge and countdown before the campaign starts', () => {
    const nowSeconds = 1_000_000_000n
    render(<CampaignCard campaign={{ ...campaign, startsAtSeconds: nowSeconds + 3_600n }} nowSeconds={nowSeconds} onSelect={() => {}} />)
    expect(screen.getByText('scheduled')).toBeInTheDocument()
    expect(screen.getByText('Pledging opens in 1h 0m')).toBeInTheDocument()
  })

  it('hides the scheduled state once the start time has passed', () => {
    const nowSeconds = 1_000_000_000n
    render(<CampaignCard campaign={{ ...campaign, startsAtSeconds: nowSeconds }} nowSeconds={nowSeconds} onSelect={() => {}} />)
    expect(screen.queryByText('scheduled')).not.toBeInTheDocument()
    expect(screen.queryByText(/Pledging opens/u)).not.toBeInTheDocument()
  })

  it('marks a capped campaign when the Max Goal is reached', () => {
    const nowSeconds = 1_000_000_000n
    const { rerender } = render(
      <CampaignCard
        campaign={{ ...campaign, hardCapMicroAlgos: 20_000_000n, remainingCapacityMicroAlgos: 0n }}
        nowSeconds={nowSeconds}
        onSelect={() => {}}
      />,
    )
    expect(screen.getByText('max goal reached')).toBeInTheDocument()

    rerender(
      <CampaignCard
        campaign={{ ...campaign, hardCapMicroAlgos: 20_000_000n, remainingCapacityMicroAlgos: 5_000_000n }}
        nowSeconds={nowSeconds}
        onSelect={() => {}}
      />,
    )
    expect(screen.queryByText('max goal reached')).not.toBeInTheDocument()
  })
})

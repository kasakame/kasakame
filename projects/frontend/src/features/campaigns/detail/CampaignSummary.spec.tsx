import { SECONDS_PER_DAY } from '@kasakame/constants'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { explorerAccountUrl } from '../../../lib/explorer'
import { formatDeadline } from '../../../lib/format'
import { CAMPAIGN_NOW_SECONDS, campaignViewModel } from '../../../test/campaign'
import CampaignSummary from './CampaignSummary'
import type { WindowInfo } from './refundWindow'

vi.mock('../shared/CampaignImage', () => ({
  default: ({ metadataUri, title }: { metadataUri: string; title: string }) => (
    <img alt={title} data-testid="campaign-image" data-uri={metadataUri} />
  ),
}))

const WINDOW_INFO: WindowInfo = {
  endsAt: 2_000_000_000n,
  windowSeconds: 45n * BigInt(SECONDS_PER_DAY),
  sweepTarget: 'SWEEP',
}

describe('CampaignSummary', () => {
  it('renders the title, status, metadata, and viewer pledge', () => {
    render(
      <CampaignSummary
        campaign={campaignViewModel('open', {
          title: 'My first novel',
          metadataUri: 'ipfs://QmExample',
          myPledgeMicroAlgos: 1_000_000n,
        })}
        creatorDisplayName={null}
        nowSeconds={CAMPAIGN_NOW_SECONDS}
        metadata={{ description: 'A story', category: 'books' }}
        percent={50}
        title="My first novel"
        windowInfo={null}
      />,
    )

    expect(screen.getByRole('heading', { level: 1, name: 'My first novel' })).toBeInTheDocument()
    expect(screen.getByText('My first novel')).toBeInTheDocument()
    expect(screen.getByText('open')).toBeInTheDocument()
    expect(screen.queryByText(/ipfs:\/\/QmExample/u)).not.toBeInTheDocument()
    expect(screen.getByText('A story')).toBeInTheDocument()
    expect(screen.getByText('Category: books')).toBeInTheDocument()
    expect(screen.getByText(/Your pledge/u)).toBeInTheDocument()
    expect(screen.getByTestId('campaign-image')).toHaveAttribute('data-uri', 'ipfs://QmExample')
    expect(screen.getByRole('progressbar', { name: 'Funding progress for My first novel' })).toHaveAttribute('aria-valuenow', '50')
    const creatorLink = screen.getByRole('link', { name: 'CREATO...REATOR (opens in a new tab)' })
    expect(creatorLink).toHaveAttribute('href', explorerAccountUrl('CREATOR'))
    expect(creatorLink).toHaveAttribute('target', '_blank')
  })

  it('uses the creator profile display name when available', () => {
    render(
      <CampaignSummary
        campaign={campaignViewModel('open')}
        creatorDisplayName="Alex Rivera"
        nowSeconds={CAMPAIGN_NOW_SECONDS}
        metadata={null}
        percent={0}
        title="Named creator"
        windowInfo={null}
      />,
    )

    expect(screen.getByRole('link', { name: 'Alex Rivera (opens in a new tab)' })).toHaveAttribute('href', explorerAccountUrl('CREATOR'))
  })

  it('renders the refund window banner for a failed campaign', () => {
    render(
      <CampaignSummary
        campaign={campaignViewModel('failed')}
        creatorDisplayName={null}
        nowSeconds={CAMPAIGN_NOW_SECONDS}
        metadata={null}
        percent={0}
        title="Failed"
        windowInfo={WINDOW_INFO}
      />,
    )

    expect(screen.getByText(/Refunds are open until/u)).toBeInTheDocument()
    expect(screen.getByText(/refund window: 45 days; protocol minimum: 30 days/u)).toBeInTheDocument()
    expect(screen.getByText(/SWEEP/u)).toHaveClass('wrap-break-word')
  })

  it('renders the refund window without an end date for an unsettled failed campaign', () => {
    render(
      <CampaignSummary
        campaign={campaignViewModel('failed')}
        creatorDisplayName={null}
        nowSeconds={CAMPAIGN_NOW_SECONDS}
        metadata={null}
        percent={0}
        title="Unsettled"
        windowInfo={{ windowSeconds: 730n * BigInt(SECONDS_PER_DAY), sweepTarget: 'SWEEP_TARGET_ADDRESS' }}
      />,
    )

    expect(screen.getByText(/Refund window: 730 days from settlement \(protocol minimum: 30 days\)/u)).toBeInTheDocument()
    expect(screen.getByText(/SWEEP_TARGET_ADDRESS/u)).toHaveClass('wrap-break-word')
  })

  it('caps the progress bar at 100%, renders zero percent, and hides an absent pledge', () => {
    const { rerender } = render(
      <CampaignSummary
        campaign={campaignViewModel('successful')}
        creatorDisplayName={null}
        nowSeconds={CAMPAIGN_NOW_SECONDS}
        metadata={null}
        percent={150}
        title="Funded"
        windowInfo={null}
      />,
    )
    expect(screen.getByTestId('progress-fill').style.width).toBe('100%')
    expect(screen.getByRole('progressbar', { name: 'Funding progress for Funded' })).toHaveAttribute('aria-valuenow', '100')
    expect(screen.getByText('Your pledge')).toBeInTheDocument()
    expect(screen.getByText('-')).toBeInTheDocument()
    expect(screen.queryByText(/Refunds are open until/u)).not.toBeInTheDocument()

    rerender(
      <CampaignSummary
        campaign={campaignViewModel('open', { goalMicroAlgos: 0n, raisedMicroAlgos: 5_000_000n })}
        creatorDisplayName={null}
        nowSeconds={CAMPAIGN_NOW_SECONDS}
        metadata={null}
        percent={0}
        title="Empty goal"
        windowInfo={null}
      />,
    )
    expect(screen.getByTestId('progress-fill').style.width).toBe('0%')
    expect(screen.getByRole('progressbar', { name: 'Funding progress for Empty goal' })).toHaveAttribute('aria-valuenow', '0')
  })

  it('omits an empty metadata URI and missing metadata fields', () => {
    render(
      <CampaignSummary
        campaign={campaignViewModel('open', { metadataUri: '' })}
        creatorDisplayName={null}
        nowSeconds={CAMPAIGN_NOW_SECONDS}
        metadata={{}}
        percent={0}
        title="Bare"
        windowInfo={null}
      />,
    )

    expect(screen.queryByText(/ipfs:\/\//u)).not.toBeInTheDocument()
    expect(screen.queryByText(/Category:/u)).not.toBeInTheDocument()
    expect(screen.queryByText('Max Goal')).not.toBeInTheDocument()
    expect(screen.queryByText('scheduled')).not.toBeInTheDocument()
  })

  it('omits the creator link for an empty creator address', () => {
    render(
      <CampaignSummary
        campaign={campaignViewModel('open', { creator: '' })}
        creatorDisplayName={null}
        nowSeconds={CAMPAIGN_NOW_SECONDS}
        metadata={null}
        percent={0}
        title="Anonymous"
        windowInfo={null}
      />,
    )

    expect(screen.queryByText(/Created by/u)).not.toBeInTheDocument()
  })

  it('shows a scheduled badge, start time, and countdown for a scheduled campaign', () => {
    const startsAt = CAMPAIGN_NOW_SECONDS + 7_200n
    render(
      <CampaignSummary
        campaign={campaignViewModel('open', { startsAtSeconds: startsAt })}
        creatorDisplayName={null}
        nowSeconds={CAMPAIGN_NOW_SECONDS}
        metadata={null}
        percent={0}
        title="Scheduled"
        windowInfo={null}
      />,
    )

    expect(screen.getByText('scheduled')).toBeInTheDocument()
    expect(screen.getByText('Starts')).toBeInTheDocument()
    expect(screen.getByText(formatDeadline(startsAt))).toBeInTheDocument()
    expect(screen.getByText('Starts in')).toBeInTheDocument()
    expect(screen.getByText('2h 0m')).toBeInTheDocument()
  })

  it('shows the Max Goal and remaining capacity for a capped campaign', () => {
    render(
      <CampaignSummary
        campaign={campaignViewModel('open', {
          hardCapMicroAlgos: 20_000_000n,
          remainingCapacityMicroAlgos: 5_000_000n,
        })}
        creatorDisplayName={null}
        nowSeconds={CAMPAIGN_NOW_SECONDS}
        metadata={null}
        percent={50}
        title="Capped"
        windowInfo={null}
      />,
    )

    expect(screen.getByText('Max Goal')).toBeInTheDocument()
    expect(screen.getByText('20 ALGO')).toBeInTheDocument()
    expect(screen.getByText('Remaining capacity')).toBeInTheDocument()
    expect(screen.getByText('5 ALGO')).toBeInTheDocument()
    expect(screen.queryByText('max goal reached')).not.toBeInTheDocument()
    expect(screen.queryByText(/no longer accepts pledges/u)).not.toBeInTheDocument()
  })

  it('marks the Max Goal reached and explains the deadline-based rules', () => {
    render(
      <CampaignSummary
        campaign={campaignViewModel('open', {
          hardCapMicroAlgos: 20_000_000n,
          remainingCapacityMicroAlgos: 0n,
        })}
        creatorDisplayName={null}
        nowSeconds={CAMPAIGN_NOW_SECONDS}
        metadata={null}
        percent={100}
        title="Reached"
        windowInfo={null}
      />,
    )

    expect(screen.getByText('max goal reached')).toBeInTheDocument()
    expect(screen.getByText('0 ALGO')).toBeInTheDocument()
    expect(
      screen.getByText(
        /This campaign has reached its Max Goal and no longer accepts pledges\. Cancel and claim rules still follow the deadline\./u,
      ),
    ).toBeInTheDocument()
  })

  it('does not mark an ended campaign as cap reached', () => {
    render(
      <CampaignSummary
        campaign={campaignViewModel('successful', {
          hardCapMicroAlgos: 20_000_000n,
          remainingCapacityMicroAlgos: 0n,
        })}
        creatorDisplayName={null}
        nowSeconds={CAMPAIGN_NOW_SECONDS}
        metadata={null}
        percent={100}
        title="Ended"
        windowInfo={null}
      />,
    )

    expect(screen.queryByText('max goal reached')).not.toBeInTheDocument()
    expect(screen.queryByText(/no longer accepts pledges/u)).not.toBeInTheDocument()
  })
})

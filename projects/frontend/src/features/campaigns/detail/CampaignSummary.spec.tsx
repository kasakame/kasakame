import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CAMPAIGN_NOW_SECONDS, campaignViewModel } from '../../../test/campaign'
import CampaignSummary from './CampaignSummary'
import type { WindowInfo } from './refundWindow'

vi.mock('../shared/CampaignImage', () => ({
  default: ({ metadataUri, title }: { metadataUri: string; title: string }) => (
    <img alt={title} data-testid="campaign-image" data-uri={metadataUri} />
  ),
}))

const WINDOW_INFO: WindowInfo = { endsAt: 2_000_000_000n, sweepTarget: 'SWEEP' }

describe('CampaignSummary', () => {
  it('renders the title, status, metadata, and viewer pledge', () => {
    render(
      <CampaignSummary
        campaign={campaignViewModel('open', {
          title: 'My first novel',
          metadataUri: 'ipfs://QmExample',
          myPledgeMicroAlgos: 1_000_000n,
        })}
        nowSeconds={CAMPAIGN_NOW_SECONDS}
        metadata={{ description: 'A story', category: 'books' }}
        percent={50}
        title="My first novel"
        windowInfo={null}
      />,
    )

    expect(screen.getByText('My first novel')).toBeInTheDocument()
    expect(screen.getByText('open')).toBeInTheDocument()
    expect(screen.getByText(/ipfs:\/\/QmExample/u)).toBeInTheDocument()
    expect(screen.getByText('A story')).toBeInTheDocument()
    expect(screen.getByText('Category: books')).toBeInTheDocument()
    expect(screen.getByText(/Your pledge/u)).toBeInTheDocument()
    expect(screen.getByTestId('campaign-image')).toHaveAttribute('data-uri', 'ipfs://QmExample')
    expect(screen.getByRole('progressbar', { name: 'Funding progress for My first novel' })).toHaveAttribute('aria-valuenow', '50')
  })

  it('renders the refund window banner for a failed campaign', () => {
    render(
      <CampaignSummary
        campaign={campaignViewModel('failed')}
        nowSeconds={CAMPAIGN_NOW_SECONDS}
        metadata={null}
        percent={0}
        title="Failed"
        windowInfo={WINDOW_INFO}
      />,
    )

    expect(screen.getByText(/Refunds are open until/u)).toBeInTheDocument()
    expect(screen.getByText(/SWEEP/u)).toBeInTheDocument()
  })

  it('caps the progress bar at 100%, renders zero percent, and hides an absent pledge', () => {
    const { rerender } = render(
      <CampaignSummary
        campaign={campaignViewModel('successful')}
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
        nowSeconds={CAMPAIGN_NOW_SECONDS}
        metadata={{}}
        percent={0}
        title="Bare"
        windowInfo={null}
      />,
    )

    expect(screen.queryByText(/ipfs:\/\//u)).not.toBeInTheDocument()
    expect(screen.queryByText(/Category:/u)).not.toBeInTheDocument()
  })
})

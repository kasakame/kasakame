import type { CampaignViewModel } from '../../../lib/campaign'

/** Tailwind background class for a campaign status badge. */
export const campaignStatusBadge: Record<CampaignViewModel['status'], string> = {
  open: 'bg-badge-open',
  successful: 'bg-badge-successful',
  failed: 'bg-badge-failed',
}

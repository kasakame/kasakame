import type { CatalogMetadata } from '../../../lib/backend'
import type { CampaignViewModel } from '../../../lib/campaign'
import CampaignCard from '../shared/CampaignCard'
import type { BrowseFilters } from './browseFilters'
import { ALL_STATUSES } from './browseFilters'

interface CampaignListResultsProps {
  campaigns: CampaignViewModel[]
  deletedCampaigns: CampaignViewModel[]
  catalogMetadata: ReadonlyMap<bigint, CatalogMetadata>
  nowSeconds: bigint
  page: number
  filters: BrowseFilters
  searchQuery: string
  onSelectCampaign: (id: bigint) => void
}

function liveEmptyMessage(searchQuery: string, page: number, filters: BrowseFilters): string {
  if (searchQuery !== '') return `No active campaigns match “${searchQuery}”.`
  if (page === 1 && filters.status === ALL_STATUSES && filters.category === '') return 'No campaigns yet. Create the first one!'
  return 'No campaigns match this view.'
}

const CampaignListResults = ({
  campaigns,
  deletedCampaigns,
  catalogMetadata,
  nowSeconds,
  page,
  filters,
  searchQuery,
  onSelectCampaign,
}: CampaignListResultsProps) => {
  const trimmedQuery = searchQuery.trim()
  const normalizedQuery = trimmedQuery.toLowerCase()
  const matchesTitle = (campaign: CampaignViewModel): boolean => campaign.title.toLowerCase().includes(normalizedQuery)
  const filteredCampaigns = normalizedQuery === '' ? campaigns : campaigns.filter(matchesTitle)
  const filteredDeletedCampaigns = normalizedQuery === '' ? deletedCampaigns : deletedCampaigns.filter(matchesTitle)

  if (normalizedQuery !== '' && filteredCampaigns.length === 0 && filteredDeletedCampaigns.length === 0) {
    return (
      <p role="status" className="text-muted">
        No campaigns match “{trimmedQuery}”. Try another title or clear the search.
      </p>
    )
  }

  return (
    <>
      {filteredCampaigns.length === 0 ? (
        <p role="status" className="text-muted">
          {liveEmptyMessage(trimmedQuery, page, filters)}
        </p>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-4">
          {filteredCampaigns.map((campaign) => (
            <CampaignCard
              key={campaign.id.toString()}
              campaign={campaign}
              metadata={catalogMetadata.get(campaign.id)}
              nowSeconds={nowSeconds}
              onSelect={onSelectCampaign}
            />
          ))}
        </div>
      )}
      {filteredDeletedCampaigns.length > 0 && (
        <section className="mt-8">
          <h2 className="m-0 mb-1 text-xl">Deleted campaigns</h2>
          <p className="mt-0 mb-4 text-sm text-muted">
            These campaigns were removed on-chain; their unrefunded pledges stay refundable from the vault until each refund window closes.
          </p>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-4">
            {filteredDeletedCampaigns.map((campaign) => (
              <CampaignCard key={campaign.id.toString()} campaign={campaign} nowSeconds={nowSeconds} onSelect={onSelectCampaign} as="h3" />
            ))}
          </div>
        </section>
      )}
    </>
  )
}

export default CampaignListResults

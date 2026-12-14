import type { CatalogPage, StatusFilter } from './useCatalogPage'
import { ALL_STATUSES } from './useCatalogPage'

const STATUS_FILTERS: { value: StatusFilter; label: string }[] = [
  { value: ALL_STATUSES, label: 'All statuses' },
  { value: 'open', label: 'Active' },
  { value: 'successful', label: 'Funded' },
  { value: 'failed', label: 'Failed' },
]

type CampaignListToolbarProps = Pick<CatalogPage, 'statusFilter' | 'page' | 'nextOffset' | 'changeStatus' | 'nextPage' | 'previousPage'>

const CampaignListToolbar = ({ statusFilter, page, nextOffset, changeStatus, nextPage, previousPage }: CampaignListToolbarProps) => (
  <div className="mb-4 flex flex-wrap items-center gap-3">
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter campaigns by status">
      {STATUS_FILTERS.map((filter) => (
        <button
          key={filter.value}
          type="button"
          aria-pressed={statusFilter === filter.value}
          className={`cursor-pointer rounded-full border px-3 py-1 text-sm ${
            statusFilter === filter.value ? 'border-teal bg-teal text-white' : 'border-line bg-card text-muted hover:text-ink'
          }`}
          onClick={() => {
            changeStatus(filter.value)
          }}
        >
          {filter.label}
        </button>
      ))}
    </div>
    {(page > 1 || nextOffset !== undefined) && (
      <div className="ml-auto flex items-center gap-3 text-sm">
        <button
          type="button"
          className="cursor-pointer text-muted underline hover:text-ink disabled:cursor-default disabled:no-underline disabled:opacity-50"
          disabled={page === 1}
          onClick={previousPage}
        >
          Previous
        </button>
        <span className="text-muted">Page {page}</span>
        <button
          type="button"
          className="cursor-pointer text-muted underline hover:text-ink disabled:cursor-default disabled:no-underline disabled:opacity-50"
          disabled={nextOffset === undefined}
          onClick={nextPage}
        >
          Next
        </button>
      </div>
    )}
  </div>
)

export default CampaignListToolbar

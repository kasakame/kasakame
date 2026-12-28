import { CATEGORIES } from '../shared/metadata'
import { parseBrowseSort, SORT_OPTIONS, STATUS_OPTIONS } from './browseFilters'
import type { CatalogPage } from './useCatalogPage'

type CampaignListToolbarProps = Pick<
  CatalogPage,
  | 'statusFilter'
  | 'categoryFilter'
  | 'sort'
  | 'page'
  | 'nextOffset'
  | 'changeStatus'
  | 'changeCategory'
  | 'changeSort'
  | 'nextPage'
  | 'previousPage'
>

const CampaignListToolbar = ({
  statusFilter,
  categoryFilter,
  sort,
  page,
  nextOffset,
  changeStatus,
  changeCategory,
  changeSort,
  nextPage,
  previousPage,
}: CampaignListToolbarProps) => (
  <div className="mb-4 flex flex-wrap items-center gap-3">
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter campaigns by status">
      {STATUS_OPTIONS.map((filter) => (
        <button
          key={filter.value}
          type="button"
          aria-pressed={statusFilter === filter.value}
          className={`cursor-pointer rounded-full border px-3 py-1 text-sm ${
            statusFilter === filter.value ? 'border-teal bg-teal text-white' : 'border-control bg-card text-muted hover:text-ink'
          }`}
          onClick={() => {
            changeStatus(filter.value)
          }}
        >
          {filter.label}
        </button>
      ))}
    </div>
    <label className="flex items-center gap-2 text-sm text-muted">
      Category
      <select
        value={categoryFilter}
        className="rounded-md border border-control bg-card px-3 py-1 text-sm text-ink"
        onChange={(event) => {
          changeCategory(event.currentTarget.value)
        }}
      >
        <option value="">All categories</option>
        {CATEGORIES.map((category) => (
          <option key={category} value={category}>
            {category}
          </option>
        ))}
      </select>
    </label>
    <label className="flex items-center gap-2 text-sm text-muted">
      Sort
      <select
        value={sort}
        className="rounded-md border border-control bg-card px-3 py-1 text-sm text-ink"
        onChange={(event) => {
          changeSort(parseBrowseSort(event.currentTarget.value))
        }}
      >
        {SORT_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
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

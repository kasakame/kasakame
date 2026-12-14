interface BrowseReadNoticesProps {
  error: string | null
  onRetry: () => void
  deletedReadFailed: boolean
  totalsReadFailed: boolean
}

const BrowseReadNotices = ({ error, onRetry, deletedReadFailed, totalsReadFailed }: BrowseReadNoticesProps) => (
  <>
    {error !== null && (
      <div className="mb-4 flex items-center gap-3 text-sm text-badge-failed">
        <p className="m-0">{error}</p>
        <button type="button" className="cursor-pointer text-muted underline hover:text-ink" onClick={onRetry}>
          Try again
        </button>
      </div>
    )}
    {(deletedReadFailed || totalsReadFailed) && (
      <div className="mb-4 flex flex-col gap-1 text-sm text-badge-failed">
        {deletedReadFailed && <p className="m-0">Some deleted campaigns could not be loaded.</p>}
        {totalsReadFailed && <p className="m-0">Some pledge totals could not be loaded.</p>}
      </div>
    )}
  </>
)

export default BrowseReadNotices

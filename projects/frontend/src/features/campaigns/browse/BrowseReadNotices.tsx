interface BrowseReadNoticesProps {
  error: string | null
  onRetry: () => void
  deletedReadFailed: boolean
  totalsReadFailed: boolean
}

const BrowseReadNotices = ({ error, onRetry, deletedReadFailed, totalsReadFailed }: BrowseReadNoticesProps) => {
  const messages = [
    ...(error === null ? [] : [error]),
    ...(deletedReadFailed ? ['Some deleted campaigns could not be loaded.'] : []),
    ...(totalsReadFailed ? ['Some pledge totals could not be loaded.'] : []),
  ]
  if (messages.length === 0) return null
  return (
    <div role="alert" className="mb-4 flex flex-col gap-1 text-sm text-badge-failed">
      {messages.map((message) => (
        <p key={message} className="m-0">
          {message}
        </p>
      ))}
      <button type="button" className="cursor-pointer self-start text-muted underline hover:text-ink" onClick={onRetry}>
        Try again
      </button>
    </div>
  )
}

export default BrowseReadNotices

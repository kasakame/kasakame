interface LeavesErrorProps {
  onRetry: () => void
}

/**
 * Shared pledge-read failure notice for live and deleted campaigns.
 *
 * @param root0 Component props.
 * @param root0.onRetry Retry handler for the pledge read.
 * @returns The notice with its retry button.
 */
const LeavesError = ({ onRetry }: LeavesErrorProps) => (
  <div className="mt-5 rounded-md border border-danger/40 bg-danger/10 p-3 text-sm text-danger">
    <p role="alert" className="m-0 text-danger">
      Could not load your pledges.
    </p>
    <button
      type="button"
      className="mt-2 cursor-pointer rounded-md border border-teal bg-teal px-4 py-2 text-sm text-white hover:border-teal-dark hover:bg-teal-dark"
      onClick={onRetry}
    >
      Retry
    </button>
  </div>
)

export default LeavesError

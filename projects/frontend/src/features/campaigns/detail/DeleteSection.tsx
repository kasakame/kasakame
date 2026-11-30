const DELETE_FEE_ALGO = '≈0.005 ALGO'

interface DeleteSectionProps {
  busy: boolean
  busyAction: string | null
  onDelete: () => void
}

const DeleteSection = ({ busy, busyAction, onDelete }: DeleteSectionProps) => (
  <div className="mt-5 border-t border-line pt-5">
    <button
      type="button"
      className="cursor-pointer rounded-md border border-danger bg-danger px-4 py-2 text-sm text-white hover:brightness-90 disabled:cursor-not-allowed disabled:opacity-50"
      disabled={busy}
      onClick={onDelete}
    >
      {busy && busyAction === 'delete' ? 'Deleting…' : 'Delete campaign'}
    </button>
    <p className="text-sm text-muted">Network fee {DELETE_FEE_ALGO}.</p>
  </div>
)

export default DeleteSection

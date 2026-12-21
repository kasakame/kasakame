import { MAX_GOAL_MICRO_ALGOS, MICRO_ALGOS_PER_ALGO } from '@kasakame/constants'
import { useEffect, useState } from 'react'
import { useCreateCampaign } from './useCreateCampaign'

interface CreateCampaignFormProps {
  /** Called with the new app id after a successful create. */
  onCreated: (appId: bigint) => void
  onCancel: () => void
}

const CATEGORIES = ['Art', 'Music', 'Film', 'Games', 'Books', 'Tech']
const MAX_GOAL_ALGO = Number(MAX_GOAL_MICRO_ALGOS / MICRO_ALGOS_PER_ALGO)

const CreateCampaignForm = ({ onCreated, onCancel }: CreateCampaignFormProps) => {
  const form = useCreateCampaign(onCreated)
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  useEffect(() => {
    setConfirmingDelete(false)
  }, [form.pendingSetup])

  return (
    <form
      aria-labelledby="create-campaign-title"
      className="mt-5 border-t border-line pt-5"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void form.handleSubmit()
      }}
    >
      <h3 id="create-campaign-title" className="m-0 mb-3 text-lg">
        Create a campaign
      </h3>
      <p className="m-0 mb-3 text-sm text-muted">Title, cover, description, goal, and end date are required. Category is optional.</p>
      <label className="mb-3 block text-sm text-muted">
        Title
        <input
          type="text"
          required
          placeholder="e.g. My first novel"
          value={form.title}
          onChange={(e) => {
            form.setTitle(e.target.value)
          }}
          className="mb-3 w-full rounded-md border border-line px-3 py-2 focus:border-teal focus:outline-none"
        />
      </label>
      <div className="mb-1 flex items-center gap-2">
        <input
          id="cover-file"
          type="file"
          required
          accept="image/png,image/jpeg,image/webp,image/gif"
          onChange={(e) => {
            // Change events carry a FileList, but the DOM type is nullable.
            form.setImageFile(e.target.files?.[0] ?? null)
          }}
          className="peer sr-only"
        />
        <label
          htmlFor="cover-file"
          className="cursor-pointer rounded-md border border-teal bg-teal px-4 py-2 text-sm text-white peer-focus-visible:ring-2 peer-focus-visible:ring-teal peer-focus-visible:ring-offset-2 hover:border-teal-dark hover:bg-teal-dark"
        >
          Choose cover
        </label>
        <span className="min-w-0 flex-1 truncate text-sm text-muted">{form.imageFile?.name ?? 'No file chosen'}</span>
      </div>
      <p className="m-0 mb-3 text-xs text-muted">PNG, JPEG, WebP, or GIF up to 5 MiB.</p>
      <label className="mb-3 block text-sm text-muted">
        Description
        <textarea
          required
          placeholder="What is this campaign about?"
          value={form.description}
          onChange={(e) => {
            form.setDescription(e.target.value)
          }}
          rows={3}
          className="mb-3 w-full rounded-md border border-line px-3 py-2 focus:border-teal focus:outline-none"
        />
      </label>
      <label className="mb-3 block text-sm text-muted">
        Category (optional)
        <select
          value={form.category}
          onChange={(e) => {
            form.setCategory(e.target.value)
          }}
          className="mb-3 w-full rounded-md border border-line px-3 py-2 focus:border-teal focus:outline-none"
        >
          <option value="">Select a category</option>
          {CATEGORIES.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </label>
      <label className="mb-3 block text-sm text-muted">
        Goal (ALGO)
        <input
          type="number"
          required
          min="0"
          max={MAX_GOAL_ALGO}
          step="any"
          placeholder="e.g. 100"
          value={form.goal}
          onChange={(e) => {
            form.setGoal(e.target.value)
          }}
          className="mb-3 w-full rounded-md border border-line px-3 py-2 focus:border-teal focus:outline-none"
        />
      </label>
      <label className="mb-3 block text-sm text-muted">
        End date and time
        <input
          type="datetime-local"
          required
          min={form.minDeadline}
          max={form.maxDeadline}
          value={form.deadline}
          onChange={(e) => {
            form.setDeadline(e.target.value)
          }}
          className="mb-1 w-full rounded-md border border-line px-3 py-2 focus:border-teal focus:outline-none"
        />
        <span className="block text-xs text-muted">
          {form.deadlinePreview === undefined ? 'Choose when the campaign ends.' : `Ends ${form.deadlinePreview}.`} Between 1 and 180 days
          from now.
        </span>
      </label>
      <div className="flex gap-2">
        <button
          type="button"
          className="cursor-pointer rounded-md border border-teal bg-teal px-4 py-2 text-sm text-white hover:border-teal-dark hover:bg-teal-dark disabled:cursor-not-allowed disabled:opacity-50"
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="submit"
          className="cursor-pointer rounded-md border border-teal bg-teal px-4 py-2 text-sm text-white hover:border-teal-dark hover:bg-teal-dark disabled:cursor-not-allowed disabled:opacity-50"
          disabled={!form.canSubmit}
        >
          {form.busyAction === 'create' ? 'Creating…' : 'Create'}
        </button>
      </div>
      {form.pendingSetup && (
        <div className="mt-3">
          <p className="mb-2 text-sm text-muted">
            Your campaign was created, but its setup did not finish, so it cannot accept pledges yet. Resume setup, or delete the campaign
            to recover the locked ALGO.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="cursor-pointer rounded-md border border-teal bg-teal px-4 py-2 text-sm text-white hover:border-teal-dark hover:bg-teal-dark disabled:cursor-not-allowed disabled:opacity-50"
              disabled={form.busy}
              onClick={() => void form.handleRetryRegistration()}
            >
              {form.busyAction === 'retry' ? 'Resuming…' : 'Resume setup'}
            </button>
            {confirmingDelete ? (
              <>
                <button
                  type="button"
                  className="cursor-pointer rounded-md border border-line px-4 py-2 text-sm hover:bg-mist disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={form.busy}
                  onClick={() => void form.handleDeletePendingCampaign()}
                >
                  Confirm delete
                </button>
                <button
                  type="button"
                  className="cursor-pointer rounded-md border border-line px-4 py-2 text-sm hover:bg-mist disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={form.busy}
                  onClick={() => {
                    setConfirmingDelete(false)
                  }}
                >
                  Keep campaign
                </button>
              </>
            ) : (
              <button
                type="button"
                className="cursor-pointer rounded-md border border-line px-4 py-2 text-sm hover:bg-mist disabled:cursor-not-allowed disabled:opacity-50"
                disabled={form.busy}
                onClick={() => {
                  setConfirmingDelete(true)
                }}
              >
                Delete campaign
              </button>
            )}
            <button
              type="button"
              className="cursor-pointer rounded-md border border-line px-4 py-2 text-sm hover:bg-mist disabled:cursor-not-allowed disabled:opacity-50"
              disabled={form.busy}
              onClick={form.handleDismissRegistration}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
      {form.message && (
        <p role={form.messageTone} className="mt-3 mb-0 text-sm text-muted">
          {form.message}
        </p>
      )}
    </form>
  )
}

export default CreateCampaignForm

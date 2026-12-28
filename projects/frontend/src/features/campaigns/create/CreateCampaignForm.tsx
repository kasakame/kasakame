import { useEffect, useState } from 'react'
import { messageToneClass } from '../shared/messageTone'
import CampaignDetailsFields from './CampaignDetailsFields'
import CampaignTermsFields from './CampaignTermsFields'
import { useCreateCampaign } from './useCreateCampaign'

interface CreateCampaignFormProps {
  /** Called with the new app id after a successful create. */
  onCreated: (appId: bigint) => void
  onCancel: () => void
}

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
      <h1 id="create-campaign-title" className="m-0 mb-3 text-page-title">
        Create a campaign
      </h1>
      <p className="m-0 mb-3 text-sm text-muted">
        Title, cover, description, goal, and end date are required. Category, Max Goal, and start date are optional.
      </p>
      <CampaignDetailsFields form={form} />
      <CampaignTermsFields form={form} />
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
          disabled={form.busy || form.pendingSetup !== null}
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
                  className="cursor-pointer rounded-md border border-control px-4 py-2 text-sm hover:bg-mist disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={form.busy}
                  onClick={() => void form.handleDeletePendingCampaign()}
                >
                  Confirm delete
                </button>
                <button
                  type="button"
                  className="cursor-pointer rounded-md border border-control px-4 py-2 text-sm hover:bg-mist disabled:cursor-not-allowed disabled:opacity-50"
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
                className="cursor-pointer rounded-md border border-control px-4 py-2 text-sm hover:bg-mist disabled:cursor-not-allowed disabled:opacity-50"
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
              className="cursor-pointer rounded-md border border-control px-4 py-2 text-sm hover:bg-mist disabled:cursor-not-allowed disabled:opacity-50"
              disabled={form.busy}
              onClick={form.handleDismissRegistration}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
      {form.message && (
        <p role={form.messageTone} className={`mt-3 mb-0 text-sm ${messageToneClass(form.messageTone)}`}>
          {form.message}
        </p>
      )}
    </form>
  )
}

export default CreateCampaignForm

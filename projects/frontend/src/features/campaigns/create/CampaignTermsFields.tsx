import { MAX_GOAL_MICRO_ALGOS, MICRO_ALGOS_PER_ALGO, MIN_GOAL_MICRO_ALGOS } from '@kasakame/constants'
import type { CreateCampaignState } from './useCreateCampaign'

const MAX_GOAL_ALGO = Number(MAX_GOAL_MICRO_ALGOS / MICRO_ALGOS_PER_ALGO)
const MIN_GOAL_ALGO = Number(MIN_GOAL_MICRO_ALGOS) / Number(MICRO_ALGOS_PER_ALGO)

interface CampaignTermsFieldsProps {
  form: Pick<
    CreateCampaignState,
    | 'goal'
    | 'setGoal'
    | 'hardCap'
    | 'setHardCap'
    | 'startsAt'
    | 'setStartsAt'
    | 'startsAtPreview'
    | 'minStartsAt'
    | 'maxStartsAt'
    | 'deadline'
    | 'setDeadline'
    | 'deadlinePreview'
    | 'deadlineRange'
    | 'minDeadline'
    | 'maxDeadline'
    | 'fieldErrors'
  >
}

const CampaignTermsFields = ({ form }: CampaignTermsFieldsProps) => (
  <>
    <div className="mb-3">
      <label htmlFor="create-goal" className="mb-1 block text-sm text-muted">
        Goal (ALGO, required)
      </label>
      <input
        id="create-goal"
        type="number"
        name="goal"
        required
        autoComplete="off"
        min={MIN_GOAL_ALGO}
        max={MAX_GOAL_ALGO}
        step="any"
        placeholder="e.g. 100 ALGO…"
        value={form.goal}
        aria-invalid={form.fieldErrors.goal ? true : undefined}
        aria-describedby={form.fieldErrors.goal ? 'create-goal-hint create-goal-error' : 'create-goal-hint'}
        onChange={(e) => {
          form.setGoal(e.target.value)
        }}
        className="w-full rounded-md border border-control bg-card px-3 py-2"
      />
      <span id="create-goal-hint" className="mt-1 block text-xs text-muted">
        Minimum {MIN_GOAL_ALGO} ALGO.
      </span>
      {form.fieldErrors.goal && (
        <span id="create-goal-error" role="alert" className="mt-1 block text-xs text-danger">
          {form.fieldErrors.goal}
        </span>
      )}
    </div>
    <div className="mb-3">
      <label htmlFor="create-hard-cap" className="mb-1 block text-sm text-muted">
        Max Goal (ALGO, optional)
      </label>
      <input
        id="create-hard-cap"
        type="number"
        name="hardCap"
        autoComplete="off"
        min="0"
        max={MAX_GOAL_ALGO}
        step="any"
        placeholder="e.g. 500 ALGO…"
        value={form.hardCap}
        aria-invalid={form.fieldErrors.hardCap ? true : undefined}
        aria-describedby={form.fieldErrors.hardCap ? 'create-hard-cap-hint create-hard-cap-error' : 'create-hard-cap-hint'}
        onChange={(e) => {
          form.setHardCap(e.target.value)
        }}
        className="w-full rounded-md border border-control bg-card px-3 py-2"
      />
      <span id="create-hard-cap-hint" className="mt-1 block text-xs text-muted">
        Leave blank for uncapped funding. Must be at least the goal and at most 10 billion ALGO.
      </span>
      {form.fieldErrors.hardCap && (
        <span id="create-hard-cap-error" role="alert" className="mt-1 block text-xs text-danger">
          {form.fieldErrors.hardCap}
        </span>
      )}
    </div>
    <div className="mb-3">
      <label htmlFor="create-starts-at" className="mb-1 block text-sm text-muted">
        Start date and time (optional)
      </label>
      <input
        id="create-starts-at"
        type="datetime-local"
        name="startsAt"
        autoComplete="off"
        min={form.minStartsAt}
        max={form.maxStartsAt}
        value={form.startsAt}
        aria-invalid={form.fieldErrors.startsAt ? true : undefined}
        aria-describedby={form.fieldErrors.startsAt ? 'create-starts-at-hint create-starts-at-error' : 'create-starts-at-hint'}
        onChange={(e) => {
          form.setStartsAt(e.target.value)
        }}
        className="w-full rounded-md border border-control bg-card px-3 py-2"
      />
      <span id="create-starts-at-hint" className="mt-1 block text-xs text-muted">
        {form.startsAtPreview === undefined ? 'Leave blank to start immediately.' : `Starts ${form.startsAtPreview}.`} Must be at least 5
        minutes from now and at most 90 days out.
      </span>
      {form.fieldErrors.startsAt && (
        <span id="create-starts-at-error" role="alert" className="mt-1 block text-xs text-danger">
          {form.fieldErrors.startsAt}
        </span>
      )}
    </div>
    <div className="mb-3">
      <label htmlFor="create-deadline" className="mb-1 block text-sm text-muted">
        End date and time (required)
      </label>
      <input
        id="create-deadline"
        type="datetime-local"
        name="deadline"
        required
        autoComplete="off"
        min={form.minDeadline}
        max={form.maxDeadline}
        value={form.deadline}
        aria-invalid={form.fieldErrors.deadline ? true : undefined}
        aria-describedby={form.fieldErrors.deadline ? 'create-deadline-hint create-deadline-error' : 'create-deadline-hint'}
        onChange={(e) => {
          form.setDeadline(e.target.value)
        }}
        className="w-full rounded-md border border-control bg-card px-3 py-2"
      />
      <span id="create-deadline-hint" className="mt-1 block text-xs text-muted">
        {form.deadlinePreview === undefined ? 'Choose when the campaign ends.' : `Ends ${form.deadlinePreview}.`} {form.deadlineRange}
      </span>
      {form.fieldErrors.deadline && (
        <span id="create-deadline-error" role="alert" className="mt-1 block text-xs text-danger">
          {form.fieldErrors.deadline}
        </span>
      )}
    </div>
  </>
)

export default CampaignTermsFields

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
  >
}

const CampaignTermsFields = ({ form }: CampaignTermsFieldsProps) => (
  <>
    <label className="mb-3 block text-sm text-muted">
      Goal (ALGO)
      <input
        type="number"
        name="goal"
        required
        autoComplete="off"
        min={MIN_GOAL_ALGO}
        max={MAX_GOAL_ALGO}
        step="any"
        placeholder="e.g. 100 ALGO…"
        value={form.goal}
        onChange={(e) => {
          form.setGoal(e.target.value)
        }}
        className="mb-1 w-full rounded-md border border-line px-3 py-2 focus:border-teal focus:outline-none"
      />
      <span className="block text-xs text-muted">Minimum {MIN_GOAL_ALGO} ALGO.</span>
    </label>
    <label className="mb-3 block text-sm text-muted">
      Max Goal (ALGO, optional)
      <input
        type="number"
        name="hardCap"
        autoComplete="off"
        min="0"
        max={MAX_GOAL_ALGO}
        step="any"
        placeholder="e.g. 500 ALGO…"
        value={form.hardCap}
        onChange={(e) => {
          form.setHardCap(e.target.value)
        }}
        className="mb-1 w-full rounded-md border border-line px-3 py-2 focus:border-teal focus:outline-none"
      />
      <span className="block text-xs text-muted">
        Leave blank for uncapped funding. Must be at least the goal and at most 10 billion ALGO.
      </span>
    </label>
    <label className="mb-3 block text-sm text-muted">
      Start date and time (optional)
      <input
        type="datetime-local"
        name="startsAt"
        autoComplete="off"
        min={form.minStartsAt}
        max={form.maxStartsAt}
        value={form.startsAt}
        onChange={(e) => {
          form.setStartsAt(e.target.value)
        }}
        className="mb-1 w-full rounded-md border border-line px-3 py-2 focus:border-teal focus:outline-none"
      />
      <span className="block text-xs text-muted">
        {form.startsAtPreview === undefined ? 'Leave blank to start immediately.' : `Starts ${form.startsAtPreview}.`} Must be at least 5
        minutes from now and at most 90 days out.
      </span>
    </label>
    <label className="mb-3 block text-sm text-muted">
      End date and time
      <input
        type="datetime-local"
        name="deadline"
        required
        autoComplete="off"
        min={form.minDeadline}
        max={form.maxDeadline}
        value={form.deadline}
        onChange={(e) => {
          form.setDeadline(e.target.value)
        }}
        className="mb-1 w-full rounded-md border border-line px-3 py-2 focus:border-teal focus:outline-none"
      />
      <span className="block text-xs text-muted">
        {form.deadlinePreview === undefined ? 'Choose when the campaign ends.' : `Ends ${form.deadlinePreview}.`} {form.deadlineRange}
      </span>
    </label>
  </>
)

export default CampaignTermsFields

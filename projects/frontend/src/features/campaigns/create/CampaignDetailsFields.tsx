import { CATEGORIES } from '../shared/metadata'
import type { CreateCampaignState } from './useCreateCampaign'

interface CampaignDetailsFieldsProps {
  form: Pick<
    CreateCampaignState,
    'title' | 'setTitle' | 'imageFile' | 'setImageFile' | 'description' | 'setDescription' | 'category' | 'setCategory' | 'fieldErrors'
  >
}

const CampaignDetailsFields = ({ form }: CampaignDetailsFieldsProps) => (
  <>
    <div className="mb-3">
      <label htmlFor="create-title" className="mb-1 block text-sm text-muted">
        Title (required)
      </label>
      <input
        id="create-title"
        type="text"
        name="title"
        required
        autoComplete="off"
        placeholder="e.g. My first novel…"
        value={form.title}
        aria-invalid={form.fieldErrors.title ? true : undefined}
        aria-describedby={form.fieldErrors.title ? 'create-title-error' : undefined}
        onChange={(e) => {
          form.setTitle(e.target.value)
        }}
        className="w-full rounded-md border border-control bg-card px-3 py-2"
      />
      {form.fieldErrors.title && (
        <span id="create-title-error" role="alert" className="mt-1 block text-xs text-danger">
          {form.fieldErrors.title}
        </span>
      )}
    </div>
    <div className="mb-3">
      <div className="mb-1 flex items-center gap-2">
        <input
          id="cover-file"
          name="cover"
          type="file"
          required
          autoComplete="off"
          accept="image/png,image/jpeg,image/webp,image/gif"
          aria-invalid={form.fieldErrors.cover ? true : undefined}
          aria-describedby={form.fieldErrors.cover ? 'create-cover-hint create-cover-error' : 'create-cover-hint'}
          onChange={(e) => {
            // Change events carry a FileList, but the DOM type is nullable.
            form.setImageFile(e.target.files?.[0] ?? null)
          }}
          className="peer sr-only"
        />
        <label
          htmlFor="cover-file"
          className="cursor-pointer rounded-md border border-teal bg-teal px-4 py-2 text-sm text-white peer-focus-visible:ring-2 peer-focus-visible:ring-teal peer-focus-visible:ring-offset-2 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-teal-dark hover:border-teal-dark hover:bg-teal-dark"
        >
          Choose cover (required)
        </label>
        <span className="min-w-0 flex-1 truncate text-sm text-muted">{form.imageFile?.name ?? 'No file chosen'}</span>
      </div>
      <p id="create-cover-hint" className="m-0 text-xs text-muted">
        PNG, JPEG, WebP, or GIF up to 5 MiB.
      </p>
      {form.fieldErrors.cover && (
        <p id="create-cover-error" role="alert" className="mt-1 mb-0 text-xs text-danger">
          {form.fieldErrors.cover}
        </p>
      )}
    </div>
    <div className="mb-3">
      <label htmlFor="create-description" className="mb-1 block text-sm text-muted">
        Description (required)
      </label>
      <textarea
        id="create-description"
        name="description"
        required
        autoComplete="off"
        placeholder="e.g. A community art project…"
        value={form.description}
        aria-invalid={form.fieldErrors.description ? true : undefined}
        aria-describedby={form.fieldErrors.description ? 'create-description-error' : undefined}
        onChange={(e) => {
          form.setDescription(e.target.value)
        }}
        rows={3}
        className="w-full rounded-md border border-control bg-card px-3 py-2"
      />
      {form.fieldErrors.description && (
        <span id="create-description-error" role="alert" className="mt-1 block text-xs text-danger">
          {form.fieldErrors.description}
        </span>
      )}
    </div>
    <div className="mb-3">
      <label htmlFor="create-category" className="mb-1 block text-sm text-muted">
        Category (optional)
      </label>
      <select
        id="create-category"
        name="category"
        autoComplete="off"
        value={form.category}
        onChange={(e) => {
          form.setCategory(e.target.value)
        }}
        className="w-full rounded-md border border-control bg-card px-3 py-2"
      >
        <option value="">Select a category</option>
        {CATEGORIES.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </div>
  </>
)

export default CampaignDetailsFields

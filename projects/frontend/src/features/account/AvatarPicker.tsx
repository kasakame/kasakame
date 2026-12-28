import { useEffect, useState } from 'react'
import { IMAGE_MIME_TYPES } from '../../lib/backend'
import { resolveIpfsUri } from '../../lib/ipfs'

interface AvatarPickerProps {
  avatarCid: string
  avatarFile: File | null
  displayName: string
  available: boolean
  disabled: boolean
  onSelect: (file: File) => void
  onClear: () => void
}

const AvatarPicker = ({ avatarCid, avatarFile, displayName, available, disabled, onSelect, onClear }: AvatarPickerProps) => {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)

  useEffect(() => {
    if (avatarFile === null) {
      setPreviewUrl(null)
      return
    }
    const objectUrl = URL.createObjectURL(avatarFile)
    setPreviewUrl(objectUrl)
    return () => {
      URL.revokeObjectURL(objectUrl)
    }
  }, [avatarFile])

  const savedUrl = avatarCid === '' ? null : resolveIpfsUri(`ipfs://${avatarCid}`)
  const src = previewUrl ?? savedUrl
  const hasAvatar = avatarFile !== null || avatarCid !== ''
  const initial = displayName.trim().charAt(0).toUpperCase()

  return (
    <div className="flex items-center gap-4">
      {src === null ? (
        <div
          aria-hidden="true"
          className="flex size-20 shrink-0 items-center justify-center rounded-full border border-line bg-muted/20 text-2xl font-semibold text-muted"
        >
          {initial}
        </div>
      ) : (
        <img
          src={src}
          alt="Avatar preview"
          referrerPolicy="no-referrer"
          className="size-20 shrink-0 rounded-full border border-line object-cover"
        />
      )}
      {available ? (
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="avatar-file"
              name="avatar"
              type="file"
              autoComplete="off"
              accept={IMAGE_MIME_TYPES.join(',')}
              disabled={disabled}
              aria-describedby="avatar-file-hint"
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file !== undefined) onSelect(file)
              }}
              className="peer sr-only"
            />
            <label
              htmlFor="avatar-file"
              className="cursor-pointer rounded-md border border-teal bg-teal px-4 py-2 text-sm text-white peer-focus-visible:ring-2 peer-focus-visible:ring-teal peer-focus-visible:ring-offset-2 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-teal-dark peer-disabled:cursor-not-allowed peer-disabled:opacity-50 hover:border-teal-dark hover:bg-teal-dark"
            >
              {hasAvatar ? 'Change avatar' : 'Choose avatar'}
            </label>
            {hasAvatar && (
              <button
                type="button"
                disabled={disabled}
                onClick={onClear}
                className="cursor-pointer rounded-md border border-control px-4 py-2 text-sm hover:bg-mist disabled:cursor-not-allowed disabled:opacity-50"
              >
                Remove avatar
              </button>
            )}
          </div>
          <p id="avatar-file-hint" className="m-0 text-xs text-muted">
            PNG, JPEG, WebP, or GIF up to 5 MiB. Uploaded and cropped to a square when you save.
          </p>
        </div>
      ) : (
        <p className="min-w-0 flex-1 text-sm text-muted">Avatar uploads need the backend configured.</p>
      )}
    </div>
  )
}

export default AvatarPicker

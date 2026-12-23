import { ellipseAddress } from '../../utils/ellipseAddress'
import AvatarPicker from './AvatarPicker'
import { useProfile } from './useProfile'

interface ProfileProps {
  onBack: () => void
}

const Profile = ({ onBack }: ProfileProps) => {
  const {
    activeAddress,
    loading,
    saving,
    displayName,
    setDisplayName,
    bio,
    setBio,
    avatarCid,
    avatarFile,
    avatarUploadAvailable,
    selectAvatar,
    clearAvatar,
    email,
    setEmail,
    error,
    success,
    loadError,
    retry,
    save,
  } = useProfile()

  if (!activeAddress) {
    return (
      <div className="mx-auto max-w-md py-12 text-center">
        <h1 id="profile-title" className="mb-2 text-2xl font-bold">
          Profile
        </h1>
        <p className="text-muted">Connect your wallet to view your profile.</p>
        <button
          type="button"
          className="mt-4 cursor-pointer rounded-md border border-teal bg-teal px-4 py-2 text-sm text-white hover:border-teal-dark hover:bg-teal-dark"
          onClick={onBack}
        >
          Back
        </button>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-md space-y-6">
      <div className="flex items-center justify-between">
        <h1 id="profile-title" className="text-2xl font-bold">
          Profile
        </h1>
        <button type="button" className="cursor-pointer text-sm text-muted hover:text-ink" onClick={onBack}>
          ← Back
        </button>
      </div>

      <form
        aria-labelledby="profile-title"
        className="space-y-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <div>
          <span className="mb-1 block text-sm text-muted">Address</span>
          <div className="rounded bg-muted/20 px-3 py-2 font-mono text-sm">{ellipseAddress(activeAddress)}</div>
        </div>

        <div>
          <label htmlFor="displayName" className="mb-1 block text-sm text-muted">
            Display Name
          </label>
          <input
            id="displayName"
            name="displayName"
            type="text"
            autoComplete="nickname"
            maxLength={64}
            value={displayName}
            onChange={(e) => {
              setDisplayName(e.target.value)
            }}
            className="w-full rounded-md border border-line bg-card px-3 py-2 text-sm focus:border-teal focus:ring-1 focus:ring-teal focus:outline-none"
            placeholder="e.g. Alex Rivera…"
          />
        </div>

        <div>
          <label htmlFor="bio" className="mb-1 block text-sm text-muted">
            Bio
          </label>
          <textarea
            id="bio"
            name="bio"
            autoComplete="off"
            maxLength={1000}
            value={bio}
            onChange={(e) => {
              setBio(e.target.value)
            }}
            rows={3}
            className="w-full resize-none rounded-md border border-line bg-card px-3 py-2 text-sm focus:border-teal focus:ring-1 focus:ring-teal focus:outline-none"
            placeholder="e.g. Collector and indie game fan…"
          />
        </div>

        <div>
          <span className="mb-1 block text-sm text-muted">Avatar</span>
          <AvatarPicker
            avatarCid={avatarCid}
            avatarFile={avatarFile}
            displayName={displayName}
            available={avatarUploadAvailable}
            disabled={saving || loading}
            onSelect={selectAvatar}
            onClear={clearAvatar}
          />
        </div>

        <div>
          <label htmlFor="email" className="mb-1 block text-sm text-muted">
            Email (optional, for notifications)
          </label>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            spellCheck={false}
            maxLength={320}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value)
            }}
            className="w-full rounded-md border border-line bg-card px-3 py-2 text-sm focus:border-teal focus:ring-1 focus:ring-teal focus:outline-none"
            placeholder="e.g. you@example.com…"
          />
        </div>

        {loadError && (
          <div className="flex items-center justify-between gap-3 rounded-md border border-danger/40 bg-danger/10 p-3 text-sm text-danger">
            <span role="alert">{loadError}</span>
            <button
              type="button"
              className="cursor-pointer rounded-md border border-danger px-3 py-1 text-xs text-danger hover:bg-danger/10"
              onClick={retry}
            >
              Retry
            </button>
          </div>
        )}
        {error && (
          <div role="alert" className="text-sm text-danger">
            {error}
          </div>
        )}
        {success && (
          <div role="status" className="text-sm text-teal-dark">
            {success}
          </div>
        )}

        <button
          type="submit"
          disabled={saving || loading}
          className="w-full cursor-pointer rounded-md border border-teal bg-teal px-4 py-2 text-sm text-white hover:border-teal-dark hover:bg-teal-dark disabled:cursor-not-allowed disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save Profile'}
        </button>
      </form>
    </div>
  )
}

export default Profile

import { THEMES, useSettings } from './useSettings'

interface SettingsProps {
  onBack: () => void
}

const Settings = ({ onBack }: SettingsProps) => {
  const {
    activeAddress,
    loading,
    saving,
    notifyFunded,
    setNotifyFunded,
    notifyFailed,
    setNotifyFailed,
    theme,
    setTheme,
    error,
    success,
    loadError,
    retry,
    save,
  } = useSettings()

  if (!activeAddress) {
    return (
      <div className="mx-auto max-w-md py-12 text-center">
        <h1 id="settings-title" className="mb-2 text-2xl font-bold">
          Settings
        </h1>
        <p className="text-muted">Connect your wallet to manage settings.</p>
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
        <h1 id="settings-title" className="text-2xl font-bold">
          Settings
        </h1>
        <button type="button" className="cursor-pointer text-sm text-muted hover:text-ink" onClick={onBack}>
          ← Back
        </button>
      </div>

      <form
        aria-labelledby="settings-title"
        className="space-y-6"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <fieldset className="space-y-4 rounded-lg border border-line p-4">
          <legend className="px-2 text-sm font-medium text-muted">Notifications</legend>
          <label className="flex items-center justify-between">
            <span>
              <span className="block text-sm">Funded campaigns</span>
              <span className="block text-xs text-muted">Email me when a campaign I backed reaches its goal.</span>
            </span>
            <span className="relative inline-flex cursor-pointer items-center">
              <input
                id="notify-funded"
                name="notifyFunded"
                type="checkbox"
                autoComplete="off"
                checked={notifyFunded}
                onChange={(e) => {
                  setNotifyFunded(e.target.checked)
                }}
                className="peer sr-only"
              />
              <span className="peer block h-6 w-11 rounded-full bg-muted/50 peer-checked:bg-teal peer-focus-visible:ring-2 peer-focus-visible:ring-teal peer-focus-visible:ring-offset-2 peer-focus-visible:outline-none after:absolute after:top-0.5 after:left-0.5 after:size-5 after:rounded-full after:border after:border-gray-300 after:bg-white after:transition-all after:content-[''] peer-checked:after:translate-x-full peer-checked:after:border-white motion-reduce:after:transition-none" />
            </span>
          </label>
          <label className="flex items-center justify-between">
            <span>
              <span className="block text-sm">Failed campaigns</span>
              <span className="block text-xs text-muted">Email me when a campaign I backed fails and I can refund.</span>
            </span>
            <span className="relative inline-flex cursor-pointer items-center">
              <input
                id="notify-failed"
                name="notifyFailed"
                type="checkbox"
                autoComplete="off"
                checked={notifyFailed}
                onChange={(e) => {
                  setNotifyFailed(e.target.checked)
                }}
                className="peer sr-only"
              />
              <span className="peer block h-6 w-11 rounded-full bg-muted/50 peer-checked:bg-teal peer-focus-visible:ring-2 peer-focus-visible:ring-teal peer-focus-visible:ring-offset-2 peer-focus-visible:outline-none after:absolute after:top-0.5 after:left-0.5 after:size-5 after:rounded-full after:border after:border-gray-300 after:bg-white after:transition-all after:content-[''] peer-checked:after:translate-x-full peer-checked:after:border-white motion-reduce:after:transition-none" />
            </span>
          </label>
        </fieldset>

        <fieldset className="space-y-4 rounded-lg border border-line p-4">
          <legend className="px-2 text-sm font-medium text-muted">Appearance</legend>
          <div>
            <span className="mb-2 block text-sm">Theme</span>
            <div className="flex gap-4">
              {THEMES.map((t) => (
                <label key={t} className="flex cursor-pointer items-center gap-2">
                  <input
                    type="radio"
                    name="theme"
                    value={t}
                    autoComplete="off"
                    checked={theme === t}
                    onChange={() => {
                      setTheme(t)
                    }}
                    className="peer sr-only"
                  />
                  <div
                    className={`rounded-md border px-4 py-2 text-sm transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-teal peer-focus-visible:ring-offset-2 motion-reduce:transition-none ${
                      theme === t ? 'border-teal bg-teal/10 text-teal-dark' : 'border-line hover:border-teal/50'
                    }`}
                  >
                    {t.charAt(0).toUpperCase() + t.slice(1)}
                  </div>
                </label>
              ))}
            </div>
          </div>
        </fieldset>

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
          {saving ? 'Saving…' : 'Save Settings'}
        </button>
      </form>
    </div>
  )
}

export default Settings

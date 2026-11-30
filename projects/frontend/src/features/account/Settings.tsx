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
        <h1 className="text-2xl font-bold">Settings</h1>
        <button type="button" className="cursor-pointer text-sm text-muted hover:text-ink" onClick={onBack}>
          ← Back
        </button>
      </div>

      <div className="space-y-6">
        <fieldset className="space-y-4 rounded-lg border border-line p-4">
          <legend className="px-2 text-sm font-medium text-muted">Notifications</legend>
          <div className="flex items-center justify-between">
            <div>
              <label htmlFor="notify-funded" className="block text-sm">
                Funded campaigns
              </label>
              <p className="text-xs text-muted">Email me when a campaign I backed reaches its goal.</p>
            </div>
            <label className="relative inline-flex cursor-pointer items-center">
              <input
                id="notify-funded"
                type="checkbox"
                checked={notifyFunded}
                onChange={(e) => {
                  setNotifyFunded(e.target.checked)
                }}
                className="peer sr-only"
              />
              <div className="peer h-6 w-11 rounded-full bg-muted/50 peer-checked:bg-teal peer-focus:ring-2 peer-focus:ring-teal peer-focus:outline-none after:absolute after:top-0.5 after:left-0.5 after:size-5 after:rounded-full after:border after:border-gray-300 after:bg-white after:transition-all after:content-[''] peer-checked:after:translate-x-full peer-checked:after:border-white" />
            </label>
          </div>
          <div className="flex items-center justify-between">
            <div>
              <label htmlFor="notify-failed" className="block text-sm">
                Failed campaigns
              </label>
              <p className="text-xs text-muted">Email me when a campaign I backed fails and I can refund.</p>
            </div>
            <label className="relative inline-flex cursor-pointer items-center">
              <input
                id="notify-failed"
                type="checkbox"
                checked={notifyFailed}
                onChange={(e) => {
                  setNotifyFailed(e.target.checked)
                }}
                className="peer sr-only"
              />
              <div className="peer h-6 w-11 rounded-full bg-muted/50 peer-checked:bg-teal peer-focus:ring-2 peer-focus:ring-teal peer-focus:outline-none after:absolute after:top-0.5 after:left-0.5 after:size-5 after:rounded-full after:border after:border-gray-300 after:bg-white after:transition-all after:content-[''] peer-checked:after:translate-x-full peer-checked:after:border-white" />
            </label>
          </div>
        </fieldset>

        <fieldset className="space-y-4 rounded-lg border border-line p-4">
          <legend className="px-2 text-sm font-medium text-muted">Appearance</legend>
          <div>
            <label className="mb-2 block text-sm">Theme</label>
            <div className="flex gap-4">
              {THEMES.map((t) => (
                <label key={t} className="flex cursor-pointer items-center gap-2">
                  <input
                    type="radio"
                    name="theme"
                    value={t}
                    checked={theme === t}
                    onChange={() => {
                      setTheme(t)
                    }}
                    className="peer sr-only"
                  />
                  <div
                    className={`rounded-md border px-4 py-2 text-sm transition-colors ${
                      theme === t ? 'border-teal bg-teal/10 text-teal' : 'border-line hover:border-teal/50'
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
            <span>{loadError}</span>
            <button
              type="button"
              className="cursor-pointer rounded-md border border-danger px-3 py-1 text-xs text-danger hover:bg-danger/10"
              onClick={retry}
            >
              Retry
            </button>
          </div>
        )}
        {error && <div className="text-sm text-danger">{error}</div>}
        {success && <div className="text-sm text-teal-dark">{success}</div>}

        <button
          type="button"
          disabled={saving || loading}
          className="w-full cursor-pointer rounded-md border border-teal bg-teal px-4 py-2 text-sm text-white hover:border-teal-dark hover:bg-teal-dark disabled:cursor-not-allowed disabled:opacity-50"
          onClick={() => void save()}
        >
          {saving ? 'Saving…' : 'Save Settings'}
        </button>
      </div>
    </div>
  )
}

export default Settings

/**
 * Full-page loading state for the wallet manager and lazy views.
 *
 * @returns The loading screen.
 */
export default function AppLoading() {
  return (
    <div className="flex min-h-screen items-center justify-center">
      <p role="status" className="text-muted">
        Loading KasaKame…
      </p>
    </div>
  )
}

import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { Suspense, lazy } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { logError } from '../lib/log'
import ErrorBoundary from './ErrorBoundary'

vi.mock('../lib/log', () => ({
  logError: vi.fn<typeof logError>(),
}))

const logErrorMock = vi.mocked(logError)

describe('ErrorBoundary', () => {
  // React's DEV error-boundary machinery re-reports thrown errors via jsdom's `window` error event; marking it handled silences the noisy "uncaught" traces.
  let cleanup: () => void

  beforeEach(() => {
    const handler = (event: ErrorEvent) => {
      event.preventDefault()
    }
    globalThis.addEventListener('error', handler)
    cleanup = () => {
      globalThis.removeEventListener('error', handler)
    }
  })

  afterEach(() => {
    cleanup()
  })

  it('renders children when there is no error', () => {
    render(
      <ErrorBoundary>
        <div>healthy child</div>
      </ErrorBoundary>,
    )
    expect(screen.getByText('healthy child')).toBeInTheDocument()
  })

  it('renders a fallback and the config hint for algod config errors', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    function ConfigBomb(): ReactElement {
      throw new Error('Attempt to get default algod configuration without specifying VITE_ALGOD_SERVER')
    }
    render(
      <ErrorBoundary>
        <ConfigBomb />
      </ErrorBoundary>,
    )
    expect(screen.getByText('Error occurred')).toBeInTheDocument()
    expect(screen.getByText(/Please make sure to set up your environment variables/u)).toBeInTheDocument()
    expect(screen.getByText(/\.env\.localnet/u)).toBeInTheDocument()
    expect(screen.getByText(/\.env\.testnet/u)).toBeInTheDocument()
    spy.mockRestore()
  })

  it('renders the fallback when a lazy app module fails during import', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const BrokenApp = lazy(() => Promise.reject<{ default: () => ReactElement }>(new Error('Attempt to get default algod configuration')))
    render(
      <ErrorBoundary>
        <Suspense fallback={null}>
          <BrokenApp />
        </Suspense>
      </ErrorBoundary>,
    )
    expect(await screen.findByText('Error occurred')).toBeInTheDocument()
    expect(screen.getByText(/\.env\.localnet/u)).toBeInTheDocument()
    spy.mockRestore()
  })

  it('renders the raw error message for other errors', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    function OtherBomb(): ReactElement {
      throw new Error('custom failure')
    }
    render(
      <ErrorBoundary>
        <OtherBomb />
      </ErrorBoundary>,
    )
    expect(screen.getByText('custom failure')).toBeInTheDocument()
    expect(logErrorMock).toHaveBeenCalledWith('render', expect.objectContaining({ message: 'custom failure' }))
    spy.mockRestore()
  })

  it('renders the children again after Retry', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    let shouldThrow = true
    function Flaky(): ReactElement {
      if (shouldThrow) throw new Error('flaky render')
      return <div>recovered child</div>
    }
    const user = userEvent.setup()
    render(
      <ErrorBoundary>
        <Flaky />
      </ErrorBoundary>,
    )
    expect(screen.getByText('Error occurred')).toBeInTheDocument()

    shouldThrow = false
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(screen.getByText('recovered child')).toBeInTheDocument()
    expect(screen.queryByText('Error occurred')).not.toBeInTheDocument()
    spy.mockRestore()
  })
})

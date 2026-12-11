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

const FALLBACK_MESSAGE = 'Something went wrong. Try again, or reload the page.'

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

  it('renders the generic fallback and logs a config error without internals', () => {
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
    expect(screen.getByText(FALLBACK_MESSAGE)).toBeInTheDocument()
    expect(screen.queryByText(/VITE_ALGOD_SERVER|\.env\./u)).not.toBeInTheDocument()
    expect(logErrorMock).toHaveBeenCalledWith(
      'render',
      expect.objectContaining({ message: 'Attempt to get default algod configuration without specifying VITE_ALGOD_SERVER' }),
    )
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
    expect(screen.getByText(FALLBACK_MESSAGE)).toBeInTheDocument()
    spy.mockRestore()
  })

  it('renders the generic fallback for other errors', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    function OtherBomb(): ReactElement {
      throw new Error('custom failure')
    }
    render(
      <ErrorBoundary>
        <OtherBomb />
      </ErrorBoundary>,
    )
    expect(screen.getByText(FALLBACK_MESSAGE)).toBeInTheDocument()
    expect(screen.queryByText('custom failure')).not.toBeInTheDocument()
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

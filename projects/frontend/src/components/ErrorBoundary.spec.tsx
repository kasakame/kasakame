import { render, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ErrorBoundary from './ErrorBoundary'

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
    expect(screen.getByText('Error occured')).toBeInTheDocument()
    expect(screen.getByText(/Please make sure to set up your environment variables/u)).toBeInTheDocument()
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
    spy.mockRestore()
  })
})

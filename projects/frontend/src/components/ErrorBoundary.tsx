import type { ReactNode } from 'react'
import React from 'react'
import { logError } from '../lib/log'

interface ErrorBoundaryProps {
  children: ReactNode
}

interface ErrorBoundaryState {
  hasError: boolean
}

const FALLBACK_MESSAGE = 'Something went wrong. Try again, or reload the page.'

class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props)
    this.state = { hasError: false }
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    // Update state so the next render will show the fallback UI.
    return { hasError: true }
  }

  override componentDidCatch(error: Error): void {
    logError('render', error)
  }

  private readonly retry = () => {
    this.setState({ hasError: false })
  }

  override render(): ReactNode {
    if (this.state.hasError) {
      // You can render any custom fallback UI
      return (
        <div className="flex min-h-screen items-center justify-center bg-teal">
          <div className="mx-auto max-w-md rounded-lg bg-white p-6 text-center">
            <div role="alert" className="max-w-md">
              <h1 className="text-4xl">Error occurred</h1>
              <p className="py-6">{FALLBACK_MESSAGE}</p>
              <button
                type="button"
                className="cursor-pointer rounded-md border border-teal bg-teal px-4 py-2 text-sm text-white hover:border-teal-dark hover:bg-teal-dark"
                onClick={this.retry}
              >
                Retry
              </button>
            </div>
          </div>
        </div>
      )
    }

    return this.props.children
  }
}

export default ErrorBoundary

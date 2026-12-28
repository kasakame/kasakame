import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import ExternalLink from './ExternalLink'

describe('ExternalLink', () => {
  it('opens in a new tab and announces the new-tab indicator', () => {
    render(
      <ExternalLink className="text-teal underline" href="https://example.com">
        Explorer
      </ExternalLink>,
    )

    const link = screen.getByRole('link', { name: 'Explorer (opens in a new tab)' })
    expect(link).toHaveAttribute('href', 'https://example.com')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noreferrer')
    expect(link).toHaveClass('text-teal', 'underline')
  })
})

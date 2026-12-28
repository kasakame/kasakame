import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { explorerAccountUrl } from '../../../lib/explorer'
import CreatorLink from './CreatorLink'

const CREATOR = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVWXYZ234'

describe('CreatorLink', () => {
  it('links the truncated creator address to the block explorer', () => {
    render(<CreatorLink creator={CREATOR} displayName={null} />)

    const link = screen.getByRole('link', { name: 'ABCDEF...XYZ234 (opens in a new tab)' })
    expect(link).toHaveAttribute('href', explorerAccountUrl(CREATOR))
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noreferrer')
    expect(screen.queryByText(CREATOR)).not.toBeInTheDocument()
  })

  it('prefers the creator profile display name when available', () => {
    render(<CreatorLink creator={CREATOR} displayName="Alex Rivera" />)

    expect(screen.getByRole('link', { name: 'Alex Rivera (opens in a new tab)' })).toHaveAttribute('href', explorerAccountUrl(CREATOR))
    expect(screen.queryByText('ABCDEF...XYZ234')).not.toBeInTheDocument()
  })
})

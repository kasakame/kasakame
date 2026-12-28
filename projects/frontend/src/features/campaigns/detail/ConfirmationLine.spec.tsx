import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import ConfirmationLine from './ConfirmationLine'

describe('ConfirmationLine', () => {
  it('renders nothing without a confirmation', () => {
    const { container } = render(<ConfirmationLine confirmation={null} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('renders the round and explorer link when confirmed', () => {
    render(<ConfirmationLine confirmation={{ txIds: ['TXID'], confirmedRound: 99n }} />)

    expect(screen.getByText(/Confirmed in round 99/u)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'View transaction (opens in a new tab)' })).toHaveAttribute(
      'href',
      'https://lora.algokit.io/localnet/tx/TXID',
    )
  })

  it('omits the round when the confirmation has none', () => {
    render(<ConfirmationLine confirmation={{ txIds: ['TXID'] }} />)

    expect(screen.getByText(/Confirmed ·/u)).toBeInTheDocument()
  })

  it('renders nothing when the confirmation has no transaction id', () => {
    const { container } = render(<ConfirmationLine confirmation={{ txIds: [] }} />)
    expect(container).toBeEmptyDOMElement()
  })
})

import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import DeleteSection from './DeleteSection'

describe('DeleteSection', () => {
  it('calls onDelete from the idle button', async () => {
    const onDelete = vi.fn<() => void>()
    const user = userEvent.setup()
    render(<DeleteSection busy={false} busyAction={null} onDelete={onDelete} />)

    await user.click(screen.getByRole('button', { name: 'Delete campaign' }))
    expect(onDelete).toHaveBeenCalledOnce()
    expect(screen.getByText(/Network fee/u)).toBeInTheDocument()
  })

  it('shows the deleting label and disables the button while busy', () => {
    render(<DeleteSection busy busyAction="delete" onDelete={() => {}} />)

    expect(screen.getByRole('button', { name: 'Deleting…' })).toBeDisabled()
  })

  it('keeps the idle label when another action is busy', () => {
    render(<DeleteSection busy busyAction="claim" onDelete={() => {}} />)

    expect(screen.getByRole('button', { name: 'Delete campaign' })).toBeDisabled()
  })
})

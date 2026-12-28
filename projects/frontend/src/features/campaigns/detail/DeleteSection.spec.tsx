import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import DeleteSection from './DeleteSection'

describe('DeleteSection', () => {
  it('opens the confirmation and deletes only after confirming', async () => {
    const onDelete = vi.fn<() => void>()
    const user = userEvent.setup()
    render(<DeleteSection status="failed" windowInfo={null} busy={false} busyAction={null} onDelete={onDelete} />)

    await user.click(screen.getByRole('button', { name: 'Delete campaign' }))
    expect(onDelete).not.toHaveBeenCalled()
    expect(screen.getByText(/~0\.55 ALGO locked/u)).toBeInTheDocument()
    expect(screen.getByText(/refund from the vault until the refund window closes/u)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Confirm delete' }))
    expect(onDelete).toHaveBeenCalledOnce()
  })

  it('keeps the campaign when the confirmation is dismissed', async () => {
    const onDelete = vi.fn<() => void>()
    const user = userEvent.setup()
    render(<DeleteSection status="failed" windowInfo={null} busy={false} busyAction={null} onDelete={onDelete} />)

    await user.click(screen.getByRole('button', { name: 'Delete campaign' }))
    await user.click(screen.getByRole('button', { name: 'Keep campaign' }))
    expect(onDelete).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Delete campaign' })).toBeInTheDocument()
  })

  it('names the refund window when the campaign failed', async () => {
    const user = userEvent.setup()
    render(
      <DeleteSection
        status="failed"
        windowInfo={{ endsAt: 1_700_000_000n, windowSeconds: 30n * 86_400n, sweepTarget: 'TARGET' }}
        busy={false}
        busyAction={null}
        onDelete={() => {}}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Delete campaign' }))
    expect(screen.getByText(/refund from the vault until .*2023/u)).toBeInTheDocument()
  })

  it('names the refund window for an unsettled failed campaign', async () => {
    const user = userEvent.setup()
    render(
      <DeleteSection
        status="failed"
        windowInfo={{ windowSeconds: 730n * 86_400n, sweepTarget: 'TARGET' }}
        busy={false}
        busyAction={null}
        onDelete={() => {}}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Delete campaign' }))
    expect(screen.getByText(/refund from the vault until the refund window closes/u)).toBeInTheDocument()
  })

  it('omits the refund window for a claimed campaign', async () => {
    const user = userEvent.setup()
    render(<DeleteSection status="successful" windowInfo={null} busy={false} busyAction={null} onDelete={() => {}} />)

    await user.click(screen.getByRole('button', { name: 'Delete campaign' }))
    expect(screen.getByText(/~0\.55 ALGO locked/u)).toBeInTheDocument()
    expect(screen.queryByText(/refund from the vault/u)).not.toBeInTheDocument()
  })

  it('shows the deleting label and disables the button while busy', () => {
    render(<DeleteSection status="failed" windowInfo={null} busy busyAction="delete" onDelete={() => {}} />)

    expect(screen.getByRole('button', { name: 'Deleting…' })).toBeDisabled()
  })

  it('keeps the idle label when another action is busy', () => {
    render(<DeleteSection status="failed" windowInfo={null} busy busyAction="claim" onDelete={() => {}} />)

    expect(screen.getByRole('button', { name: 'Delete campaign' })).toBeDisabled()
  })
})

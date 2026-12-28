import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import AppLoading from './AppLoading'

describe('AppLoading', () => {
  it('renders the loading message', () => {
    render(<AppLoading />)

    expect(screen.getByRole('status')).toHaveTextContent('Loading KasaKame…')
  })
})

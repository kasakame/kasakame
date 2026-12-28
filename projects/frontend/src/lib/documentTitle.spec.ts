import { describe, expect, it } from 'vitest'
import { documentTitle } from './documentTitle'

describe('documentTitle', () => {
  it('uses the base product title for Browse', () => {
    expect(documentTitle()).toBe('kasakame')
    expect(documentTitle('')).toBe('kasakame')
  })

  it('appends the active view or campaign title', () => {
    expect(documentTitle('Profile')).toBe('Profile · kasakame')
    expect(documentTitle('My first novel')).toBe('My first novel · kasakame')
  })
})

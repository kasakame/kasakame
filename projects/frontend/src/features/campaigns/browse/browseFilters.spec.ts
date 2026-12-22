import { describe, expect, it } from 'vitest'
import { DEFAULT_BROWSE_FILTERS, parseBrowseFilters, serializeBrowseFilters } from './browseFilters'

describe('browse filters', () => {
  it('defaults to every status, category, and newest sort', () => {
    expect(parseBrowseFilters(new URLSearchParams())).toStrictEqual(DEFAULT_BROWSE_FILTERS)
    expect(serializeBrowseFilters(DEFAULT_BROWSE_FILTERS).toString()).toBe('')
  })

  it('parses and serializes every supported filter value', () => {
    expect(parseBrowseFilters(new URLSearchParams('status=active&category=Games&sort=ending-soon'))).toStrictEqual({
      status: 'open',
      category: 'Games',
      sort: 'ending-soon',
    })
    expect(parseBrowseFilters(new URLSearchParams('status=funded&category= books &sort=most-funded'))).toStrictEqual({
      status: 'successful',
      category: 'Books',
      sort: 'most-funded',
    })
    expect(parseBrowseFilters(new URLSearchParams('status=failed&sort=newest'))).toStrictEqual({
      status: 'failed',
      category: '',
      sort: 'newest',
    })
    expect(serializeBrowseFilters({ status: 'successful', category: 'Books', sort: 'most-funded' }).toString()).toBe(
      'status=funded&category=Books&sort=most-funded',
    )
    expect(serializeBrowseFilters({ status: 'failed', category: '', sort: 'newest' }).toString()).toBe('status=failed')
  })

  it('falls back to defaults for unknown status, category, and sort values', () => {
    expect(parseBrowseFilters(new URLSearchParams('status=bogus&category=Unknown&sort=bogus'))).toStrictEqual(DEFAULT_BROWSE_FILTERS)
    expect(parseBrowseFilters(new URLSearchParams('status=toString&category=constructor&sort=__proto__'))).toStrictEqual(
      DEFAULT_BROWSE_FILTERS,
    )
    expect(serializeBrowseFilters({ status: 'open', category: 'Unknown', sort: 'newest' }).toString()).toBe('status=active')
  })
})

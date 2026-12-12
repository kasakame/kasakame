import { describe, expect, it } from 'vitest'
import type { SubIssueConnection } from './sub-issues.js'
import { collectSubIssues } from './sub-issues.js'

function page(numbers: number[], hasNextPage = false, endCursor: string | null = null): SubIssueConnection {
  return {
    nodes: numbers.map((number) => ({ number, state: 'OPEN' })),
    pageInfo: { hasNextPage, endCursor },
  }
}

describe('collectSubIssues', () => {
  it('returns a single page', () => {
    expect(collectSubIssues(page([1, 2]), () => page([]))).toStrictEqual([
      { number: 1, state: 'OPEN' },
      { number: 2, state: 'OPEN' },
    ])
  })

  it('follows cursors across pages', () => {
    const calls: string[] = []
    const result = collectSubIssues(page([1], true, 'a'), (after) => {
      calls.push(after)
      return after === 'a' ? page([2], true, 'b') : page([3])
    })
    expect(result.map((node) => node.number)).toStrictEqual([1, 2, 3])
    expect(calls).toStrictEqual(['a', 'b'])
  })

  it('rejects a next page without a cursor', () => {
    expect(() => collectSubIssues(page([1], true, null), () => page([2]))).toThrow('without a cursor')
  })
})

import { describe, expect, it } from 'vitest'
import type { SubIssueConnection } from './sub-issues'
import { collectSubIssues } from './sub-issues'

function page(numbers: number[], hasNextPage = false, endCursor: string | null = null): SubIssueConnection {
  return {
    nodes: numbers.map((number) => ({ number, state: 'OPEN' })),
    pageInfo: { hasNextPage, endCursor },
  }
}

describe('collectSubIssues', () => {
  it('returns a single page', async () => {
    await expect(collectSubIssues(page([1, 2]), () => Promise.resolve(page([])))).resolves.toStrictEqual([
      { number: 1, state: 'OPEN' },
      { number: 2, state: 'OPEN' },
    ])
  })

  it('follows cursors across pages', async () => {
    const calls: string[] = []
    const result = await collectSubIssues(page([1], true, 'a'), (after) => {
      calls.push(after)
      return Promise.resolve(after === 'a' ? page([2], true, 'b') : page([3]))
    })
    expect(result.map((node) => node.number)).toStrictEqual([1, 2, 3])
    expect(calls).toStrictEqual(['a', 'b'])
  })

  it('rejects a next page without a cursor', async () => {
    await expect(collectSubIssues(page([1], true, null), () => Promise.resolve(page([2])))).rejects.toThrow('without a cursor')
  })
})

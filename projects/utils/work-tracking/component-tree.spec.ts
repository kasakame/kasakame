import { describe, expect, it } from 'vitest'
import type { EpicIssue } from './component-tree.js'
import { groupEpics } from './component-tree.js'

const summary = { total: 2, completed: 1 }

function epic(number: number, parent: EpicIssue['parent']): EpicIssue {
  return { number, title: `Epic ${String(number)}`, parent, subIssuesSummary: summary }
}

describe('groupEpics', () => {
  it('groups epics by component', () => {
    const { byComponent, errors } = groupEpics(
      [epic(1, { number: 10, title: 'Tooling' }), epic(2, { number: 10, title: 'Tooling' })],
      new Set(['Tooling']),
    )
    expect(errors).toStrictEqual([])
    expect(byComponent.get('Tooling')?.map((item) => item.number)).toStrictEqual([1, 2])
  })

  it('reports an epic without a parent', () => {
    const { byComponent, errors } = groupEpics([epic(3, null)], new Set(['Tooling']))
    expect(errors).toStrictEqual(['epic #3 has no parent component'])
    expect(byComponent.size).toBe(0)
  })

  it('reports an unknown component', () => {
    const { errors } = groupEpics([epic(4, { number: 99, title: 'Missing' })], new Set(['Tooling']))
    expect(errors).toStrictEqual(['epic #4 has parent Missing, which is not in the config'])
  })
})

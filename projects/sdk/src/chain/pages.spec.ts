import { describe, expect, it } from 'vitest'
import { eachPage } from './pages.js'

describe('eachPage', () => {
  it('walks pages until the token is absent', async () => {
    const tokens: (string | undefined)[] = []
    const seen: number[] = []
    await eachPage(
      (token) => {
        tokens.push(token)
        return Promise.resolve({ items: [tokens.length], nextToken: tokens.length < 3 ? String(tokens.length) : undefined })
      },
      (items) => {
        seen.push(...items)
      },
    )

    expect(tokens).toStrictEqual([undefined, '1', '2'])
    expect(seen).toStrictEqual([1, 2, 3])
  })

  it('stops on an empty token', async () => {
    let calls = 0
    await eachPage(
      () => {
        calls += 1
        return Promise.resolve({ items: [1], nextToken: '' })
      },
      () => undefined,
    )

    expect(calls).toBe(1)
  })

  it('stops when a token repeats', async () => {
    let calls = 0
    await eachPage(
      () => {
        calls += 1
        return Promise.resolve({ items: [1], nextToken: 'same' })
      },
      () => undefined,
    )

    expect(calls).toBe(2)
  })

  it('stops at the page cap', async () => {
    let calls = 0
    await eachPage(
      () => {
        calls += 1
        return Promise.resolve({ items: [1], nextToken: String(calls) })
      },
      () => undefined,
      { maxPages: 3 },
    )

    expect(calls).toBe(3)
  })
})

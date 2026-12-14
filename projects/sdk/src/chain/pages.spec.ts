import { describe, expect, it } from 'vitest'
import { eachPage } from './pages.js'

describe('eachPage', () => {
  it('walks pages until the token is absent', async () => {
    const tokens: (string | undefined)[] = []
    const seen: number[] = []
    const { truncated } = await eachPage(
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
    expect(truncated).toBe(false)
  })

  it('stops on an empty token', async () => {
    let calls = 0
    const { truncated } = await eachPage(
      () => {
        calls += 1
        return Promise.resolve({ items: [1], nextToken: '' })
      },
      () => undefined,
    )

    expect(calls).toBe(1)
    expect(truncated).toBe(false)
  })

  it('stops when a token repeats and keeps the page already fetched', async () => {
    let calls = 0
    const seen: number[] = []
    const { truncated } = await eachPage(
      () => {
        calls += 1
        return Promise.resolve({ items: [calls], nextToken: 'same' })
      },
      (items) => {
        seen.push(...items)
      },
    )

    expect(calls).toBe(2)
    expect(seen).toStrictEqual([1, 2])
    expect(truncated).toBe(false)
  })

  it('stops at the page cap', async () => {
    let calls = 0
    const { truncated } = await eachPage(
      () => {
        calls += 1
        return Promise.resolve({ items: [1], nextToken: String(calls) })
      },
      () => undefined,
      { maxPages: 3 },
    )

    expect(calls).toBe(3)
    expect(truncated).toBe(true)
  })

  it('stops when a visitor returns false', async () => {
    let calls = 0
    const seen: number[] = []
    const { stopped, truncated } = await eachPage(
      () => {
        calls += 1
        return Promise.resolve({ items: [calls], nextToken: String(calls) })
      },
      (items) => {
        seen.push(...items)
        return seen.length < 2
      },
    )

    expect(calls).toBe(2)
    expect(seen).toStrictEqual([1, 2])
    expect(stopped).toBe(true)
    expect(truncated).toBe(false)
  })
})

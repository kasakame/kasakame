/* eslint-disable @typescript-eslint/require-await -- tiny promise fixtures for the assertion helper */
import { describe, expect, it } from 'vitest'
import { assertAccountDelta, assertBalance, assertRejectedUnchanged } from './assertions.js'

const amounts = (balance: bigint, minBalance: bigint) => ({ balance, minBalance })
const resolved =
  <T>(value: T) =>
  () =>
    Promise.resolve(value)
const rejected = (message: string) => () => Promise.reject(new Error(message))

describe('assertBalance', () => {
  it('passes a matching balance', () => {
    expect(() => {
      assertBalance('account', 10n, 10n)
    }).not.toThrow()
  })

  it('names the label and both values on failure', () => {
    expect(() => {
      assertBalance('account', 10n, 11n)
    }).toThrow('account balance: expected 11, got 10')
  })
})

describe('assertAccountDelta', () => {
  it('checks both deltas', () => {
    expect(() => {
      assertAccountDelta('account', amounts(10n, 5n), amounts(15n, 7n), { balance: 5n, minBalance: 2n })
    }).not.toThrow()
  })

  it('checks only the balance when minBalance is omitted', () => {
    expect(() => {
      assertAccountDelta('account', amounts(10n, 5n), amounts(15n, 99n), { balance: 5n })
    }).not.toThrow()
  })

  it('checks only the minimum balance when balance is omitted', () => {
    expect(() => {
      assertAccountDelta('account', amounts(10n, 5n), amounts(99n, 7n), { minBalance: 2n })
    }).not.toThrow()
  })

  it('does nothing when both fields are omitted', () => {
    expect(() => {
      assertAccountDelta('account', amounts(10n, 5n), amounts(99n, 99n), {})
    }).not.toThrow()
  })

  it('reports a balance delta mismatch', () => {
    expect(() => {
      assertAccountDelta('account', amounts(10n, 5n), amounts(15n, 7n), { balance: 4n })
    }).toThrow('account balance delta: expected 4, got 5')
  })

  it('reports a minimum-balance delta mismatch', () => {
    expect(() => {
      assertAccountDelta('account', amounts(10n, 5n), amounts(15n, 7n), { minBalance: 1n })
    }).toThrow('account min balance delta: expected 1, got 2')
  })
})

describe('assertRejectedUnchanged', () => {
  it('accepts a rejection with an unchanged snapshot', async () => {
    await expect(assertRejectedUnchanged(rejected('nope'), resolved({ value: 1 }))).resolves.toBeUndefined()
  })

  it('checks a regex rejection', async () => {
    await expect(assertRejectedUnchanged(rejected('nope'), resolved(1), /nope/u)).resolves.toBeUndefined()
  })

  it('checks a validator rejection', async () => {
    await expect(assertRejectedUnchanged(rejected('nope'), resolved(1), (error) => error instanceof Error)).resolves.toBeUndefined()
  })

  it('rejects when the action succeeds', async () => {
    await expect(assertRejectedUnchanged(resolved(undefined), resolved(1))).rejects.toThrow()
  })

  it('rejects when the snapshot changes', async () => {
    let value = 0
    await expect(
      assertRejectedUnchanged(
        async () => {
          value = 1
          throw new Error('nope')
        },
        () => Promise.resolve(value),
      ),
    ).rejects.toThrow()
  })
})

import { describe, expect, it } from 'vitest'
import { CAMPAIGNS_LOCALNET, CAMPAIGNS_TESTNET } from './campaigns'

describe('demo campaigns', () => {
  it('pins the LocalNet campaign table', () => {
    expect(CAMPAIGNS_LOCALNET).toStrictEqual([
      { creator: 'alice', goalAlgo: 10, days: 1, pledgeAlgo: 4 },
      { creator: 'bob', goalAlgo: 25, days: 1, pledgeAlgo: 0 },
      { creator: 'carol', goalAlgo: 50, days: 1, pledgeAlgo: 18 },
      { creator: 'dave', goalAlgo: 5, days: 1, pledgeAlgo: 0 },
    ])
  })

  it('pins the TestNet campaign table', () => {
    expect(CAMPAIGNS_TESTNET).toStrictEqual([
      { creator: 'alice', goalAlgo: 2, days: 1, pledgeAlgo: 0.5 },
      { creator: 'carol', goalAlgo: 5, days: 1, pledgeAlgo: 1 },
    ])
  })
})

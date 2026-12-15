import { MIN_CAMPAIGN_DURATION_SECONDS } from '@kasakame/constants'
import { beforeEach, describe, expect, it } from 'vitest'
import type { WalletSession } from '../chain/clients.js'
import { SdkError } from '../errors.js'
import { setSdkLogger } from '../runtime/log.js'
import { chainMocks } from '../test/chain.js'
import { loggerMock } from '../test/logger.js'
import { configureTestSdk, resetTestSdk } from '../test/sdk.js'
import * as transactions from './index.js'
import * as fixtures from './test-fixtures.js'

const LEAF = { position: 0, amount: 1_000_000n, txidHex: 'ab'.repeat(32) }

/** One public write and the failure event it logs when preparation fails. */
interface WriteCase {
  operation: string
  event: string
  appId?: bigint
  call: (session: WalletSession) => Promise<unknown>
}

const WRITE_CASES: readonly WriteCase[] = [
  {
    operation: 'createCampaign',
    event: 'campaign.create.failed',
    call: (session) => transactions.createCampaign(session, 'Title', 'ipfs://meta', 1_000_000n, BigInt(MIN_CAMPAIGN_DURATION_SECONDS)),
  },
  {
    operation: 'registerCampaign',
    event: 'campaign.register.failed',
    appId: 9n,
    call: (session) => transactions.registerCampaign(9n, session),
  },
  { operation: 'pledge', event: 'pledge.failed', appId: 9n, call: (session) => transactions.pledge(9n, session, 1_000_000n) },
  { operation: 'cancelPledge', event: 'pledge.cancel.failed', appId: 9n, call: (session) => transactions.cancelPledge(9n, session, LEAF) },
  { operation: 'refund', event: 'refund.failed', appId: 9n, call: (session) => transactions.refund(9n, session, LEAF) },
  { operation: 'claim', event: 'claim.failed', appId: 9n, call: (session) => transactions.claim(9n, session) },
  { operation: 'abortCampaign', event: 'campaign.abort.failed', appId: 9n, call: (session) => transactions.abortCampaign(9n, session) },
  { operation: 'deleteCampaign', event: 'campaign.delete.failed', appId: 9n, call: (session) => transactions.deleteCampaign(9n, session) },
  { operation: 'settleOpen', event: 'vault.settle-open.failed', appId: 9n, call: (session) => transactions.settleOpen(9n, session) },
  {
    operation: 'releaseClaimed',
    event: 'vault.release-claimed.failed',
    appId: 9n,
    call: (session) => transactions.releaseClaimed(9n, session),
  },
  { operation: 'finalize', event: 'vault.finalize.failed', appId: 9n, call: (session) => transactions.finalize(9n, session) },
]

function loggedEvents(event: string): number {
  return [...loggerMock.warn.mock.calls, ...loggerMock.error.mock.calls].filter(([name]) => name === event).length
}

beforeEach(() => {
  fixtures.resetMocks()
  setSdkLogger(loggerMock)
})

describe('write preparation failures', () => {
  it.each(WRITE_CASES)('$operation logs one failure when the session is not configured', async ({ operation, event, appId, call }) => {
    resetTestSdk()
    setSdkLogger(loggerMock)

    const failure = await call(fixtures.session).catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(SdkError)
    expect(failure).toMatchObject({
      type: 'validation',
      code: 'sdk-not-configured',
      operation,
      ...(appId === undefined ? {} : { appId }),
    })
    expect(loggedEvents(event)).toBe(1)
  })

  it.each(WRITE_CASES)('$operation logs one failure when the fee read fails', async ({ operation, event, appId, call }) => {
    configureTestSdk()
    setSdkLogger(loggerMock)
    chainMocks.getSuggestedParams.mockRejectedValueOnce(Object.assign(new Error('service unavailable'), { status: 503 }))

    const failure = await call(fixtures.session).catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(SdkError)
    expect(failure).toMatchObject({ type: 'network', operation, ...(appId === undefined ? {} : { appId }) })
    expect(loggedEvents(event)).toBe(1)
  })
})

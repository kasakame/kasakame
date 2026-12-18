import {
  CONTRACT_CODES,
  LOOKUP_CODES,
  NETWORK_CODES,
  REGISTRY_CODES,
  SdkError,
  SESSION_CODES,
  STATE_CODES,
  VALIDATION_CODES,
  WALLET_CODES,
} from '@kasakame/sdk'
import { describe, expect, it, vi } from 'vitest'
import type { CommandName } from '../../options.js'
import { cliErrorMessage, codeMessage, formatFailureDetail, reportFailure } from './error-messages.js'

const ALL_CODES = [
  ...Object.values(CONTRACT_CODES),
  ...Object.values(VALIDATION_CODES),
  ...Object.values(LOOKUP_CODES),
  ...Object.values(STATE_CODES),
  ...Object.values(REGISTRY_CODES),
  ...Object.values(WALLET_CODES),
  ...Object.values(SESSION_CODES),
  ...Object.values(NETWORK_CODES),
].sort()

// Codes without dedicated copy; the type, prefix, or command fallback is deliberate.
const FALLBACK_CODES: readonly string[] = [
  'account-funded',
  'amount-must-be-greater-than-zero',
  'application-exists',
  'bad-frontier-length',
  'bad-path-length',
  'bad-root-length',
  'box-must-have-value',
  'campaign-has-not-started-yet',
  'campaign-not-found',
  'campaign-not-indexed',
  'campaign-program-hash-must-be-32-bytes',
  'campaign-state-missing',
  'campaign-vault-is-not-the-official-vault',
  'creator-cannot-pledge-to-their-own-campaign',
  'credit-amount-mismatch',
  'credit-app-mismatch',
  'credit-args-mismatch',
  'credit-must-be-a-noop-call',
  'credit-must-be-the-final-transaction-in-the-group',
  'credit-must-call-the-vault',
  'credit-must-come-from-the-pledger',
  'credit-must-follow-pledge',
  'credit-pledge-app-mismatch',
  'credit-pledge-args-mismatch',
  'credit-pledge-must-be-a-noop-call',
  'credit-pledge-selector-mismatch',
  'credit-pledge-sender-mismatch',
  'credit-selector-mismatch',
  'deadline-must-be-at-least-one-day-out',
  'deadline-too-far',
  'delete-args-mismatch',
  'delete-must-be-deleteapplication',
  'delete-must-come-from-the-creator',
  'delete-must-follow-unregister',
  'delete-must-target-the-campaign',
  'delete-selector-mismatch',
  'expired',
  'goal-below-minimum',
  'goal-too-large',
  'hard-cap-below-goal',
  'hard-cap-too-large',
  'hash-mismatch',
  'insufficient-vault-storage-reserve',
  'invalid-array-length-header',
  'invalid-campaign-status',
  'invalid-number-of-bytes-for-arc4-dynamic-array-arc4-uint8',
  'invalid-number-of-bytes-for-arc4-static-array-arc4-uint8-32',
  'invalid-number-of-bytes-for-arc4-uint64',
  'leaf-must-not-be-zero',
  'matching-payment-not-found-in-group',
  'metadata-uri-must-be-117-bytes-or-fewer',
  'missing-bytecode',
  'must-be-called-from-the-top-level',
  'must-be-called-on-app-creation',
  'n-above-maximum',
  'no-signer',
  'not-a-campaign',
  'not-initialized',
  'not-the-campaign-app',
  'not-the-official-vault-program',
  'nothing-to-claim',
  'nothing-to-pay-back',
  'official-program-hash-not-configured',
  'official-vault-not-configured',
  'only-the-campaign-creator-can-register',
  'only-the-campaign-creator-can-unregister',
  'only-the-creator-can-abort',
  'only-the-creator-can-claim',
  'only-the-creator-can-delete',
  'paidin-overflow',
  'payment-must-be-made-to-the-registry',
  'payment-must-be-made-to-the-vault',
  'payment-must-come-from-the-caller',
  'payment-must-not-close',
  'payment-must-not-rekey',
  'pledge-below-minimum',
  'pledge-must-be-greater-than-zero',
  'pledge-too-large',
  'raised-overflow',
  'rate-limited',
  'refund-must-be-greater-than-zero',
  'refund-window-too-long',
  'refund-window-too-short',
  'register-must-be-the-final-transaction-in-the-group',
  'registration-deposit-must-be-exact',
  'registry-required',
  'sdk-not-configured',
  'server-error',
  'start-time-must-be-in-the-future',
  'start-time-too-far',
  'sweep-target-must-not-be-the-registry',
  'sweep-target-must-not-be-the-vault',
  'sweep-target-must-not-be-zero',
  'timeout',
  'title-must-be-123-bytes-or-fewer',
  'title-must-not-be-empty',
  'totalliability-overflow',
  'transaction-type-is-appl',
  'transaction-type-is-pay',
  'unreachable',
  'unregister-app-mismatch',
  'unregister-args-mismatch',
  'unregister-must-be-a-noop-call',
  'unregister-must-call-the-registry',
  'unregister-must-come-from-the-creator',
  'unregister-must-precede-delete',
  'unregister-selector-mismatch',
  'vault-already-bound',
  'vault-box-missing',
  'vault-is-not-bound-to-this-registry',
  'vault-mismatch',
  'vault-program-hash-must-be-32-bytes',
  'vault-program-hash-not-configured',
  'vault-refund-window-mismatch',
  'vault-required',
  'vault-sweep-target-mismatch',
]

describe('cliErrorMessage', () => {
  it('maps known SDK codes', () => {
    expect(cliErrorMessage(new SdkError('contract', 'x', { code: 'campaign-is-not-open' }), 'withdraw')).toBe(
      'The campaign is no longer open.',
    )
    expect(cliErrorMessage(new SdkError('contract', 'x', { code: 'goal-was-reached-no-refunds' }), 'refund')).toBe(
      'The campaign reached its goal; there is nothing to refund.',
    )
    expect(cliErrorMessage(new SdkError('contract', 'x', { code: 'refund-window-closed' }), 'refund')).toBe('The refund window has closed.')
    expect(cliErrorMessage(new SdkError('contract', 'x', { code: 'campaign-reached-maximum-size' }), 'withdraw')).toBe(
      'The campaign is full and cannot accept more pledges.',
    )
    expect(cliErrorMessage(new SdkError('contract', 'x', { code: 'campaign-not-claimed' }), 'release-claimed')).toBe(
      'The campaign vault box is not claimed.',
    )
    expect(cliErrorMessage(new SdkError('contract', 'x', { code: 'campaign-balance-outstanding' }), 'release-claimed')).toBe(
      'The campaign balance is still outstanding.',
    )
    expect(cliErrorMessage(new SdkError('contract', 'x', { code: 'campaign-is-not-failed' }), 'finalize')).toBe(
      'The campaign is not settled as failed.',
    )
    expect(cliErrorMessage(new SdkError('contract', 'x', { code: 'campaign-vault-mismatch' }), 'settle-open')).toBe(
      'The campaign belongs to a different vault.',
    )
    expect(cliErrorMessage(new SdkError('contract', 'x', { code: 'unknown-campaign' }), 'finalize')).toBe('The campaign has no vault box.')
    expect(cliErrorMessage(new SdkError('contract', 'x', { code: 'only-the-creator-can-delete' }), 'delete')).toBe(
      'Only the campaign creator can do that.',
    )
    expect(cliErrorMessage(new SdkError('contract', 'x', { code: 'only-the-campaign-creator-can-register' }), 'claim')).toBe(
      'Only the campaign creator can do that.',
    )
    expect(cliErrorMessage(new SdkError('contract', 'x', { code: 'campaign-already-claimed' }), 'claim')).toBe(
      'The campaign has already been claimed.',
    )
    expect(cliErrorMessage(new SdkError('contract', 'x', { code: 'cannot-delete-a-campaign-with-live-pledges' }), 'delete')).toBe(
      'The campaign still has live pledges, so it cannot be deleted.',
    )
    expect(cliErrorMessage(new SdkError('contract', 'x', { code: 'check-globalstate-exists' }), 'claim')).toBe(
      'The campaign no longer exists.',
    )
    expect(cliErrorMessage(new SdkError('contract', 'x', { code: 'unknown-position' }), 'refund')).toBe(
      'That pledge is no longer part of the campaign.',
    )
    expect(cliErrorMessage(new SdkError('state', 'x', { code: STATE_CODES.missingRegistry }), 'delete')).toBe(
      'The vault has no registry configured.',
    )
    expect(cliErrorMessage(new SdkError('state', 'x', { code: STATE_CODES.missingRefundWindow }), 'refund')).toBe(
      'The vault has no refund window configured.',
    )
    expect(cliErrorMessage(new SdkError('state', 'x', { code: STATE_CODES.missingSweepTarget }), 'finalize')).toBe(
      'The vault has no sweep target configured.',
    )
    expect(cliErrorMessage(new SdkError('state', 'x', { code: STATE_CODES.invalidBox }), 'refund')).toBe(
      'The campaign vault box data is invalid.',
    )
  })

  it('maps every SDK contract code or lists it as a deliberate fallback', () => {
    const unmapped = ALL_CODES.filter((code) => codeMessage(code) === undefined)
    expect(unmapped).toStrictEqual(FALLBACK_CODES)
  })

  it('maps SDK kinds', () => {
    expect(cliErrorMessage(SdkError.fromCode('proof-does-not-match-root', 'logic eval error'), 'refund')).toBe(
      'Another pledge or refund landed first. Retry the command.',
    )
    expect(cliErrorMessage(new SdkError('lookup', 'application 1 not found'), 'claim', 1n)).toBe(
      'Campaign 1 was not found. It may have been deleted.',
    )
    expect(cliErrorMessage(new SdkError('lookup', 'application 1 not found'), 'claim')).toBe(
      'The campaign was not found. It may have been deleted.',
    )
    expect(cliErrorMessage(new SdkError('network', 'fetch failed'), 'refund')).toBe(
      'Could not reach the chain. Check your connection and try again.',
    )
    expect(cliErrorMessage(SdkError.fromCode('campaign-is-not-open', 'campaign is not open'), 'refund')).toBe(
      'The campaign is no longer open.',
    )
    expect(cliErrorMessage(new SdkError('registry', 'hash mismatch'), 'claim')).toBe(
      'This CLI does not match the campaign registry. Update kasakame and retry.',
    )
    expect(cliErrorMessage(new SdkError('validation', 'goal too large'), 'claim')).toBe('goal too large')
  })

  it('falls back per command for unknown and contract failures', () => {
    const expected: [CommandName, string][] = [
      ['refund', 'Could not refund the pledges. Please try again.'],
      ['withdraw', 'Could not withdraw the pledges. Please try again.'],
      ['claim', 'Could not claim the campaign. Please try again.'],
      ['abort', 'Could not abort the campaign. Please try again.'],
      ['delete', 'Could not delete the campaign. Please try again.'],
      ['settle-open', 'Could not settle the campaign. Please try again.'],
      ['finalize', 'Could not finalize the campaign. Please try again.'],
      ['release-claimed', 'Could not release the campaign vault box. Please try again.'],
      ['pledges', 'Could not read pledges from the indexer. Check your connection and try again.'],
      ['campaigns', 'Could not read campaigns from the indexer. Check your connection and try again.'],
      ['login', 'Could not connect the wallet. Please try again.'],
      ['whoami', 'Could not read the wallet session. Please try again.'],
      ['logout', 'Could not disconnect the wallet. Please try again.'],
    ]
    for (const [command, message] of expected) {
      expect(cliErrorMessage(new SdkError('unknown', 'logic eval error'), command)).toBe(message)
      expect(cliErrorMessage(new SdkError('contract', 'some assert'), command)).toBe(message)
    }
    expect(cliErrorMessage(new SdkError('unknown', 'boom'))).toBe('Command failed. Please try again.')
  })

  it('keeps CLI errors but hides chain traces', () => {
    expect(cliErrorMessage(new Error('--vault is required on localnet'), 'refund')).toBe('--vault is required on localnet')
    expect(cliErrorMessage(new Error('transaction ABC: logic eval error: unexpected assert. Details: pc=12'), 'refund')).toBe(
      'Could not refund the pledges. Please try again.',
    )
    expect(cliErrorMessage(undefined, 'claim')).toBe('Could not claim the campaign. Please try again.')
  })

  it('maps wallet rejections and dead sessions', () => {
    expect(cliErrorMessage(new Error('Transaction rejected by user'), 'refund')).toBe('Transaction rejected in the wallet.')
    expect(cliErrorMessage(new Error('PeraWalletConnect was not initialized correctly.'), 'refund')).toBe(
      'Wallet session expired. Run `kasakame login` again.',
    )
    expect(cliErrorMessage(new SdkError('wallet', 'x'), 'refund')).toBe('Transaction rejected in the wallet.')
    expect(cliErrorMessage(new SdkError('session', 'x'), 'refund')).toBe('Wallet session expired. Run `kasakame login` again.')
    expect(cliErrorMessage(new Error('The wallet disconnected. Run `kasakame login` again.'), 'login')).toBe(
      'The wallet disconnected. Run `kasakame login` again.',
    )
    expect(cliErrorMessage(new SdkError('session', 'x', { code: SESSION_CODES.disconnected }), 'login')).toBe(
      'The wallet disconnected. Run `kasakame login` again.',
    )
  })
})

describe('formatFailureDetail', () => {
  it('renders every SdkError field, trace, cause chain, and stack', () => {
    const rootCause = 'socket closed'
    const middleCause = new Error('fetch failed', { cause: rootCause })
    const sdkCause = SdkError.fromCode(NETWORK_CODES.timeout, 'indexer timeout', {
      operation: 'fetchCampaignHeader',
      appId: 7n,
      cause: middleCause,
    })
    const error = SdkError.fromCode(CONTRACT_CODES.proofDoesNotMatchRoot, 'logic eval error: proof does not match root', {
      operation: 'refund',
      appId: 42n,
      txId: 'TX123',
      pc: 128,
      trace: ['127: assert <--- Error', '128: return'],
      cause: sdkCause,
    })

    const lines = formatFailureDetail(error)

    expect(lines[0]).toBe('[detail] type=contract code=proof-does-not-match-root operation=refund appId=42 txId=TX123 pc=128')
    expect(lines[1]).toBe('[detail] message: logic eval error: proof does not match root')
    expect(lines).toContain('[detail] trace:')
    expect(lines).toContain('[detail]   127: assert <--- Error')
    expect(lines).toContain('[detail]   128: return')
    expect(lines).toContain('[detail] cause: SdkError (type=network code=timeout operation=fetchCampaignHeader appId=7): indexer timeout')
    expect(lines).toContain('[detail] cause: Error: fetch failed')
    expect(lines).toContain('[detail] cause: socket closed')
    expect(lines).toContain('[detail] stack:')
    expect(lines.some((line) => line.startsWith('[detail]   SdkError: logic eval error'))).toBe(true)
  })

  it('omits absent SdkError fields and empty trace or stack', () => {
    const error = new SdkError('unknown', 'unexpected', { trace: [] })
    delete error.stack

    expect(formatFailureDetail(error)).toStrictEqual(['[detail] type=unknown', '[detail] message: unexpected'])
  })

  it('renders a plain Error with its stack and stops on circular causes', () => {
    const first = new Error('outer')
    const second = new Error('inner', { cause: first })
    Object.defineProperty(first, 'cause', { value: second })

    const lines = formatFailureDetail(first)

    expect(lines[0]).toBe('[detail] message: outer')
    expect(lines[1]).toBe('[detail] cause: Error: inner')
    expect(lines[2]).toBe('[detail] cause: [Circular]')
    expect(lines[3]).toBe('[detail] stack:')
  })

  it('renders a non-Error value as a single detail line', () => {
    expect(formatFailureDetail('rejected')).toStrictEqual(['[detail] rejected'])
  })
})

describe('reportFailure', () => {
  it('prints only the friendly message outside debug', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      reportFailure('Error', new SdkError('network', 'fetch failed'), { command: 'claim', appId: 1n })

      expect(errorSpy).toHaveBeenCalledTimes(1)
      expect(errorSpy).toHaveBeenCalledWith('Error: Could not reach the chain. Check your connection and try again.')
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('adds detail lines at debug level', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const error = new SdkError('network', 'fetch failed')
      delete error.stack
      reportFailure('Pledge #2 failed', error, { command: 'refund', appId: 9n, logLevel: 'debug' })

      expect(errorSpy).toHaveBeenNthCalledWith(1, 'Pledge #2 failed: Could not reach the chain. Check your connection and try again.')
      expect(errorSpy).toHaveBeenNthCalledWith(2, '[detail] type=network')
      expect(errorSpy).toHaveBeenNthCalledWith(3, '[detail] message: fetch failed')
    } finally {
      errorSpy.mockRestore()
    }
  })
})

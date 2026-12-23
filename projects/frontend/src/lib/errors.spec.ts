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
import { describe, expect, it } from 'vitest'
import { codeMessage, errorMessage, isDismissalError, isWrongNetworkError, WALLET_NETWORK_COPY } from './errors'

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

// Codes without dedicated copy; the type, prefix, or action fallback is deliberate.
const FALLBACK_CODES: readonly string[] = [
  'account-funded',
  'amount-must-be-greater-than-zero',
  'application-exists',
  'bad-frontier-length',
  'bad-path-length',
  'bad-root-length',
  'box-must-have-value',
  'campaign-has-not-started-yet',
  'campaign-is-not-failed',
  'campaign-not-claimed',
  'campaign-not-found',
  'campaign-not-indexed',
  'campaign-program-hash-must-be-32-bytes',
  'campaign-state-missing',
  'campaign-vault-is-not-the-official-vault',
  'campaign-vault-mismatch',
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
  'deadline-has-passed',
  'delete-args-mismatch',
  'delete-must-be-deleteapplication',
  'delete-must-come-from-the-creator',
  'delete-must-follow-unregister',
  'delete-must-target-the-campaign',
  'delete-selector-mismatch',
  'disconnected',
  'expired',
  'hash-mismatch',
  'insufficient-vault-storage-reserve',
  'invalid-array-length-header',
  'invalid-box',
  'invalid-campaign-status',
  'invalid-number-of-bytes-for-arc4-dynamic-array-arc4-uint8',
  'invalid-number-of-bytes-for-arc4-static-array-arc4-uint8-32',
  'invalid-number-of-bytes-for-arc4-uint64',
  'leaf-must-not-be-zero',
  'matching-payment-not-found-in-group',
  'missing-bytecode',
  'missing-refund-window',
  'missing-registry',
  'missing-sweep-target',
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
  'pledge-must-be-greater-than-zero',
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
  'sweep-target-must-not-be-the-registry',
  'sweep-target-must-not-be-the-vault',
  'sweep-target-must-not-be-zero',
  'timeout',
  'totalliability-overflow',
  'transaction-type-is-appl',
  'transaction-type-is-pay',
  'unknown-campaign',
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

describe('codeMessage', () => {
  it('returns mapped copy for known codes and nothing otherwise', () => {
    expect(codeMessage('campaign-not-registered')).toBe('This campaign is not ready to accept pledges yet.')
    expect(codeMessage('campaign-not-claimed')).toBeUndefined()
    expect(codeMessage(undefined)).toBeUndefined()
  })

  it('maps every SDK contract code or lists it as a deliberate fallback', () => {
    const unmapped = ALL_CODES.filter((code) => codeMessage(code) === undefined)
    expect(unmapped).toStrictEqual(FALLBACK_CODES)
  })
})

describe('error predicates', () => {
  it('isDismissalError matches closed wallet popups only', () => {
    expect(isDismissalError(new Error('Connect modal is closed by user'))).toBe(true)
    expect(isDismissalError(new Error('Connect is cancelled by user'))).toBe(true)
    expect(isDismissalError(new Error('modal_closed'))).toBe(true)
    expect(isDismissalError(new Error('no extension'))).toBe(false)
    expect(isDismissalError(undefined)).toBe(false)
    expect(isDismissalError(new SdkError('state', 'cancelled by user'))).toBe(false)
  })

  it('isWrongNetworkError matches wallet chain mismatches only', () => {
    expect(isWrongNetworkError(new Error('Wrong network. Switch to TestNet.'))).toBe(true)
    expect(isWrongNetworkError(new Error('Network mismatch'))).toBe(true)
    expect(
      isWrongNetworkError(Object.assign(new Error('Failed to sign transaction'), { data: { type: 'SIGN_TXN_NETWORK_MISMATCH' } })),
    ).toBe(true)
    expect(isWrongNetworkError(Object.assign(new Error('Could not connect'), { data: { type: 'CONNECT_NETWORK_NOT_SUPPORTED' } }))).toBe(
      true,
    )
    expect(isWrongNetworkError(new Error('Network unreachable'))).toBe(false)
    expect(isWrongNetworkError(new Error('Could not reach the chain'))).toBe(false)
    expect(isWrongNetworkError(Object.assign(new Error('Failed to sign data'), { data: { type: 'SIGN_DATA' } }))).toBe(false)
    expect(
      isWrongNetworkError(
        new SdkError('unknown', 'Failed to sign transaction', {
          cause: Object.assign(new Error('Failed to sign transaction'), { data: { type: 'SIGN_TXN_NETWORK_MISMATCH' } }),
        }),
      ),
    ).toBe(true)
    expect(isWrongNetworkError(new SdkError('unknown', 'Network mismatch'))).toBe(true)
    expect(isWrongNetworkError(new SdkError('wallet', 'Transaction rejected in your wallet.'))).toBe(false)
    expect(isWrongNetworkError(undefined)).toBe(false)
  })
})

describe('errorMessage', () => {
  it('reports rejections plainly for every action', () => {
    const rejection = new Error('Transaction rejected by user')
    expect(errorMessage(rejection, 'pledge')).toBe('Transaction rejected in your wallet.')
    expect(errorMessage(rejection, 'create')).toBe('Transaction rejected in your wallet.')
    expect(errorMessage(rejection, 'transaction')).toBe('Transaction rejected in your wallet.')
    expect(errorMessage(new SdkError('wallet', 'x'), 'pledge')).toBe('Transaction rejected in your wallet.')
    expect(errorMessage(new SdkError('session', 'x'), 'transaction')).toBe(
      'Transaction failed. Another pledge or refund may have landed first - please try again.',
    )
  })

  it('keeps an existing SdkError type ahead of wallet prose', () => {
    expect(errorMessage(new SdkError('state', 'cancelled by user'), 'transaction')).toBe(
      'Transaction failed. Another pledge or refund may have landed first - please try again.',
    )
    expect(errorMessage(new SdkError('network', 'disconnected'), 'transaction')).toBe(
      'Could not reach the chain. Check your connection and try again.',
    )
    expect(errorMessage(new SdkError('wallet', 'rejected'), 'pledge')).toBe('Transaction rejected in your wallet.')
  })

  it('asks the user to switch networks when the wallet is on another chain', () => {
    expect(errorMessage(new Error('Wrong network. Switch to TestNet.'), 'pledge')).toBe(WALLET_NETWORK_COPY)
    expect(
      errorMessage(Object.assign(new Error('Failed to sign transaction'), { data: { type: 'SIGN_TXN_NETWORK_MISMATCH' } }), 'create'),
    ).toBe(WALLET_NETWORK_COPY)
    // Write helpers rethrow classified failures, so the copy must survive the SdkError wrapper.
    expect(errorMessage(new SdkError('unknown', 'Network mismatch'), 'transaction')).toBe(WALLET_NETWORK_COPY)
    expect(errorMessage(new Error('Network unreachable'), 'create')).toBe('Failed to create campaign. Please try again.')
  })

  it('maps known codes to user copy', () => {
    expect(errorMessage(new SdkError('contract', 'x', { code: 'campaign-is-not-open' }), 'pledge')).toBe('This campaign is no longer open.')
    expect(errorMessage(new SdkError('contract', 'x', { code: 'pledging-is-closed' }), 'transaction')).toBe(
      'Pledging is closed for this campaign.',
    )
    expect(errorMessage(new SdkError('contract', 'x', { code: 'goal-was-reached-no-refunds' }), 'transaction')).toBe(
      'The campaign reached its goal; there is nothing to refund.',
    )
    expect(errorMessage(new SdkError('contract', 'x', { code: 'deadline-has-not-passed' }), 'transaction')).toBe(
      'The deadline has not passed yet.',
    )
    expect(errorMessage(new SdkError('contract', 'x', { code: 'refund-window-closed' }), 'transaction')).toBe(
      'The refund window has closed.',
    )
    expect(errorMessage(new SdkError('contract', 'x', { code: 'only-the-creator-can-claim' }), 'transaction')).toBe(
      'Only the campaign creator can do that.',
    )
    expect(errorMessage(new SdkError('contract', 'x', { code: 'campaign-reached-maximum-size' }), 'pledge')).toBe(
      "This campaign has reached its maximum size and can't accept new pledges.",
    )
    expect(errorMessage(new SdkError('contract', 'x', { code: 'campaign-not-registered' }), 'create')).toBe(
      'This campaign is not ready to accept pledges yet.',
    )
    expect(errorMessage(new SdkError('contract', 'x', { code: 'goal-below-minimum' }), 'create')).toBe('Goal must be at least 0.1 ALGO.')
    expect(errorMessage(new SdkError('contract', 'x', { code: 'goal-too-large' }), 'create')).toBe('Goal must be 10 billion ALGO or less.')
    expect(errorMessage(new SdkError('contract', 'x', { code: 'pledge-below-minimum' }), 'pledge')).toBe('Minimum pledge is 0.1 ALGO.')
    expect(errorMessage(new SdkError('contract', 'x', { code: 'pledge-too-large' }), 'pledge')).toBe(
      'Pledge must be 10 billion ALGO or less.',
    )
    expect(errorMessage(new SdkError('contract', 'x', { code: 'cannot-delete-a-campaign-with-live-pledges' }), 'transaction')).toBe(
      'This campaign still has live pledges, so it cannot be deleted.',
    )
    expect(errorMessage(new SdkError('contract', 'x', { code: 'check-globalstate-exists' }), 'transaction')).toBe(
      'This campaign no longer exists.',
    )
    expect(errorMessage(new SdkError('contract', 'x', { code: 'unknown-position' }), 'transaction')).toBe(
      'This pledge is no longer part of the campaign. Refresh and try again.',
    )
    expect(errorMessage(new SdkError('contract', 'x', { code: 'insufficient-campaign-balance' }), 'transaction')).toBe(
      'The campaign does not have enough funds for this action right now.',
    )
    expect(errorMessage(new SdkError('contract', 'x', { code: 'campaign-already-claimed' }), 'transaction')).toBe(
      'This campaign has already been claimed.',
    )
  })

  it('maps SDK kinds without showing the raw chain message', () => {
    const stale = SdkError.fromCode(
      'proof-does-not-match-root',
      'transaction ABC: logic eval error: proof does not match root. Details: pc=1',
    )
    expect(errorMessage(stale, 'pledge')).toBe('Another pledge or refund landed first. Please try again.')
    expect(errorMessage(stale, 'pledge')).not.toContain('logic eval')
    expect(errorMessage(new SdkError('lookup', 'application 1 not found'), 'transaction')).toBe(
      'This campaign could not be found. It may have been deleted.',
    )
    expect(errorMessage(new SdkError('network', 'fetch failed'), 'transaction')).toBe(
      'Could not reach the chain. Check your connection and try again.',
    )
    expect(errorMessage(SdkError.fromCode('campaign-is-not-open', 'campaign is not open'), 'transaction')).toBe(
      'This campaign is no longer open.',
    )
    expect(errorMessage(new SdkError('registry', 'hash mismatch'), 'create')).toBe(
      'This site is out of date. Refresh the page and try again.',
    )
  })

  it('maps failures per action and falls back for unknown kinds', () => {
    expect(errorMessage(new Error('boom'), 'pledge')).toBe('Failed to pledge. Please try again.')
    expect(errorMessage(new Error('boom'), 'create')).toBe('Failed to create campaign. Please try again.')
    expect(errorMessage(new Error('boom'), 'transaction')).toBe(
      'Transaction failed. Another pledge or refund may have landed first - please try again.',
    )
    expect(errorMessage(new SdkError('validation', 'goal too large'), 'create')).toBe('Failed to create campaign. Please try again.')
    expect(errorMessage(new SdkError('contract', 'some assert'), 'transaction')).toBe(
      'Transaction failed. Another pledge or refund may have landed first - please try again.',
    )
  })
})

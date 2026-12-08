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
import type { CommandName } from '../../options.js'
import { cliErrorMessage, codeMessage } from './error-messages.js'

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
  'amount-must-be-greater-than-zero',
  'application-exists',
  'bad-frontier-length',
  'bad-path-length',
  'bad-peaks-length',
  'bad-root-length',
  'bad-txid-length',
  'box-must-have-value',
  'campaign-already-claimed',
  'campaign-not-found',
  'campaign-not-indexed',
  'campaign-program-hash-must-be-32-bytes',
  'campaign-state-missing',
  'campaign-vault-is-not-the-official-vault',
  'cannot-delete-a-campaign-with-live-pledges',
  'check-globalstate-exists',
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
  'deadline-must-be-in-the-future',
  'deadline-too-far',
  'delete-args-mismatch',
  'delete-must-be-deleteapplication',
  'delete-must-come-from-the-creator',
  'delete-must-follow-unregister',
  'delete-must-target-the-campaign',
  'delete-selector-mismatch',
  'disconnected',
  'expired',
  'goal-below-minimum',
  'goal-too-large',
  'hash-mismatch',
  'invalid-array-length-header',
  'invalid-box',
  'invalid-campaign-status',
  'invalid-number-of-bytes-for-arc4-dynamic-array-arc4-uint8',
  'invalid-number-of-bytes-for-arc4-static-array-arc4-uint8-32',
  'invalid-number-of-bytes-for-arc4-uint64',
  'leaf-must-not-be-zero',
  'matching-payment-not-found-in-group',
  'metadata-uri-must-be-117-bytes-or-fewer',
  'missing-bytecode',
  'missing-refund-window',
  'missing-registry',
  'missing-sweep-target',
  'must-be-called-from-the-top-level',
  'must-be-called-on-app-creation',
  'n-above-maximum',
  'no-peaks',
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
  'only-the-creator-can-claim',
  'only-the-creator-can-delete',
  'paidin-overflow',
  'payment-must-be-made-to-the-registry',
  'payment-must-be-made-to-the-vault',
  'payment-must-come-from-the-caller',
  'payment-must-immediately-precede-pledge',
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
  'sweep-target-must-not-be-the-registry',
  'sweep-target-must-not-be-the-vault',
  'sweep-target-must-not-be-zero',
  'timeout',
  'title-must-be-123-bytes-or-fewer',
  'title-must-not-be-empty',
  'transaction-type-is-appl',
  'transaction-type-is-pay',
  'unknown-position',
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
      'Could not claim the campaign. Please try again.',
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
  })
})

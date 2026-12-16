import type { Account, bytes } from '@algorandfoundation/algorand-typescript'
import { Bytes, Global, OnCompleteAction, Uint64 } from '@algorandfoundation/algorand-typescript'
import { TestExecutionContext, toExternalValue } from '@algorandfoundation/algorand-typescript-testing'
import {
  CAMPAIGN_STATUS_CLAIMED,
  CAMPAIGN_STATUS_FAILED,
  CAMPAIGN_STATUS_OPEN,
  MAX_PATH_ELEMENTS,
  MAX_REFUND_WINDOW_SECONDS,
  MAX_TREE_SIZE,
  MAX_UINT64,
  MIN_REFUND_WINDOW_SECONDS,
  VAULT_BOX_STATUS_CLAIMED_HEX,
  VAULT_BOX_STATUS_FAILED_HEX,
  VAULT_BOX_STATUS_OPEN_HEX,
  ZERO_ROOT_HEX,
} from '@kasakame/constants'
import algosdk from 'algosdk'
import { beforeEach, describe, expect, test } from 'vitest'
import { ClaimTreeOracle } from '../../test/utils/oracle'
import { Campaign } from '../campaign/contract.algo'
import { ClaimsVault } from './contract.algo'

/**
 * Behavioral tests for the ClaimsVault (claim-tree design) against the offline AVM emulation; the Registry registration inner call runs on LocalNet (`test/05-bad-paths`, CON-107).
 */

const CAMPAIGN_APP_ID = 42
const REGISTRY_APP_ID = 7

// Packed box statuses: 1 = Open, 2 = Failed, 3 = Claimed.
const OPEN = Number.parseInt(VAULT_BOX_STATUS_OPEN_HEX, 16)
const FAILED = Number.parseInt(VAULT_BOX_STATUS_FAILED_HEX, 16)
const CLAIMED = Number.parseInt(VAULT_BOX_STATUS_CLAIMED_HEX, 16)

// Campaign global-state statuses: 0 = Open, 1 = Failed, 2 = Claimed.
const CAMPAIGN_OPEN = Number(CAMPAIGN_STATUS_OPEN)
const CAMPAIGN_FAILED = Number(CAMPAIGN_STATUS_FAILED)
const CAMPAIGN_CLAIMED = Number(CAMPAIGN_STATUS_CLAIMED)

describe('ClaimsVault', () => {
  const ctx = new TestExecutionContext()
  let oracle: ClaimTreeOracle

  beforeEach(() => {
    ctx.reset()
    oracle = new ClaimTreeOracle()
  })

  function createVault(sweep = ctx.defaultSender, window = MIN_REFUND_WINDOW_SECONDS, registryId = REGISTRY_APP_ID): ClaimsVault {
    const vault = ctx.contract.create(ClaimsVault)
    vault.create(ctx.any.application({ applicationId: registryId }), sweep, window)
    return vault
  }

  /**
   * The campaign app stub.
   *
   * @param creator The campaign app's creator.
   */
  function campaignApp(creator = ctx.defaultSender) {
    return ctx.any.application({ applicationId: CAMPAIGN_APP_ID, creator })
  }

  /**
   * An account whose address is the campaign app's account (to act as the inner-call sender).
   *
   * @param appId The campaign app id; defaults to the primary test campaign.
   */
  function campaignAppAccount(appId = CAMPAIGN_APP_ID) {
    return ctx.ledger.getAccount(Bytes(algosdk.decodeAddress(algosdk.getApplicationAddress(appId).toString()).publicKey))
  }

  /**
   * The vault's own app account (pledge payments go here).
   *
   * @param vault The vault contract.
   * @returns Its app account.
   */
  function vaultAccount(vault: ClaimsVault) {
    const { address } = ctx.ledger.getApplicationForContract(vault)
    return ctx.ledger.getAccount(address)
  }

  function toU64(value: number | bigint): Buffer {
    const buf = Buffer.alloc(8)
    buf.writeBigUInt64BE(BigInt(value))
    return buf
  }

  /**
   * Write a packed campaign box directly (emulates prior `credit`/`settle` calls).
   *
   * @param vault The vault contract.
   * @param appId The campaign application id (the box key).
   * @param fields The box fields.
   * @param fields.paidIn Verified inflows, in microAlgos.
   * @param fields.paidOut Outflows paid, in microAlgos.
   * @param fields.root Tree root (hex).
   * @param fields.n Position count.
   * @param fields.status Box status byte.
   * @param fields.settledAt Settlement timestamp.
   */
  function writeBox(
    vault: ClaimsVault,
    appId: number,
    fields: { paidIn: number | bigint; paidOut: number; root: string; n: number; status: number; settledAt: number },
  ): void {
    const previous = vault.campaignBox(appId).exists ? readBox(vault, appId) : undefined
    const previousUnpaid = previous ? previous.paidIn - previous.paidOut : 0n
    const nextUnpaid = BigInt(fields.paidIn) - BigInt(fields.paidOut)
    const currentLiability = toExternalValue(vault.totalLiability.value)
    vault.totalLiability.value = Uint64(currentLiability - previousUnpaid + nextUnpaid)
    vault.campaignBox(appId).value = Bytes(
      Buffer.concat([
        toU64(fields.paidIn),
        toU64(fields.paidOut),
        Buffer.from(fields.root, 'hex'),
        toU64(fields.n),
        Buffer.from([fields.status]),
        toU64(fields.settledAt),
      ]),
    )
  }

  /**
   * Read a packed campaign box back into fields.
   *
   * @param vault The vault contract.
   * @param appId The campaign application id (the box key).
   * @returns The unpacked fields.
   */
  function readBox(
    vault: ClaimsVault,
    appId: number,
  ): { paidIn: bigint; paidOut: bigint; root: string; n: bigint; status: number; settledAt: bigint } {
    const raw = Buffer.from(toExternalValue(vault.campaignBox(appId).value))
    return {
      paidIn: raw.subarray(0, 8).readBigUInt64BE(),
      paidOut: raw.subarray(8, 16).readBigUInt64BE(),
      root: raw.subarray(16, 48).toString('hex'),
      n: raw.subarray(48, 56).readBigUInt64BE(),
      status: raw[56] ?? 0,
      settledAt: raw.subarray(57, 65).readBigUInt64BE(),
    }
  }

  /**
   * A real Campaign contract standing in as the foreign app for `settleOpen` (its globals are readable on-chain).
   *
   * @param vault The vault the campaign must point at.
   * @param fields The campaign globals.
   * @param fields.status Campaign status.
   * @param fields.raised Live pledge total.
   * @param fields.goal Funding target.
   * @param fields.deadline Deadline timestamp.
   * @param fields.root Tree root (hex).
   * @param fields.n Position count.
   * @returns The application reference and its id (vault boxes are keyed by it).
   */
  function foreignCampaign(
    vault: ClaimsVault,
    fields: { status: number; raised: number; goal: number; deadline: number; root: string; n: number },
  ) {
    const campaign = ctx.contract.create(Campaign)
    // eslint-disable-next-line no-restricted-syntax, @typescript-eslint/no-unsafe-type-assertion -- the offline ledger stores an Application-typed global; the AVM stores uint64.
    ;(campaign.vault as unknown as { value: unknown }).value = toExternalValue(ctx.ledger.getApplicationForContract(vault).id)
    campaign.status.value = fields.status
    campaign.raised.value = fields.raised
    campaign.goal.value = fields.goal
    campaign.deadline.value = fields.deadline
    campaign.root.value = Bytes(Buffer.from(fields.root, 'hex'))
    campaign.n.value = fields.n
    const app = ctx.ledger.getApplicationForContract(campaign)
    return { app, id: Number(toExternalValue(app.id)) }
  }

  describe('create', () => {
    test('stores the registry, sweep target, and window', () => {
      const vault = createVault()
      expect(toExternalValue(vault.registry.value.id)).toStrictEqual(REGISTRY_APP_ID)
      expect(toExternalValue(vault.refundWindow.value)).toStrictEqual(MIN_REFUND_WINDOW_SECONDS)
      expect(toExternalValue(vault.totalLiability.value)).toStrictEqual(0)
    })

    test('rejects a window below the 30-day minimum', () => {
      const vault = ctx.contract.create(ClaimsVault)
      expect(() => {
        vault.create(ctx.any.application({ applicationId: REGISTRY_APP_ID }), ctx.defaultSender, MIN_REFUND_WINDOW_SECONDS - 1)
      }).toThrow('refund window too short')
    })

    test('accepts a window exactly at the 30-day minimum', () => {
      const vault = createVault(ctx.defaultSender, MIN_REFUND_WINDOW_SECONDS)
      expect(toExternalValue(vault.refundWindow.value)).toStrictEqual(MIN_REFUND_WINDOW_SECONDS)
    })

    test('accepts a window exactly at the 10-year maximum', () => {
      const vault = createVault(ctx.defaultSender, MAX_REFUND_WINDOW_SECONDS)
      expect(toExternalValue(vault.refundWindow.value)).toStrictEqual(MAX_REFUND_WINDOW_SECONDS)
    })

    test('rejects a window above the cap', () => {
      const vault = ctx.contract.create(ClaimsVault)
      expect(() => {
        vault.create(ctx.any.application({ applicationId: REGISTRY_APP_ID }), ctx.defaultSender, MAX_REFUND_WINDOW_SECONDS + 1)
      }).toThrow('refund window too long')
    })

    test('rejects a zero registry', () => {
      const vault = ctx.contract.create(ClaimsVault)
      expect(() => {
        vault.create(ctx.any.application({ applicationId: 0 }), ctx.defaultSender, MIN_REFUND_WINDOW_SECONDS)
      }).toThrow('registry required')
    })

    test('rejects a zero sweep target', () => {
      const vault = ctx.contract.create(ClaimsVault)
      expect(() => {
        vault.create(ctx.any.application({ applicationId: REGISTRY_APP_ID }), Global.zeroAddress, MIN_REFUND_WINDOW_SECONDS)
      }).toThrow('sweep target must not be zero')
    })

    test('rejects the vault itself as sweep target', () => {
      const vault = ctx.contract.create(ClaimsVault)
      const vaultApp = ctx.ledger.getApplicationForContract(vault)
      expect(() => {
        vault.create(ctx.any.application({ applicationId: REGISTRY_APP_ID }), vaultApp.address, MIN_REFUND_WINDOW_SECONDS)
      }).toThrow('sweep target must not be the vault')
    })

    test('rejects the Registry as sweep target', () => {
      const vault = ctx.contract.create(ClaimsVault)
      const registry = ctx.any.application({ applicationId: REGISTRY_APP_ID })
      expect(() => {
        vault.create(registry, registry.address, MIN_REFUND_WINDOW_SECONDS)
      }).toThrow('sweep target must not be the registry')
    })
  })

  describe('credit', () => {
    const PLEDGE_SELECTOR = Bytes.fromHex('a4030bd2')
    const dummyBytes = Bytes.fromHex('00')

    /**
     * A mock `Campaign.pledge` call for the credit's preceding-transaction check.
     *
     * @param app The campaign app to call.
     * @param sender The pledge sender (must match the credit caller).
     * @param selector The first app arg (the pledge selector by default).
     * @param argCount The number of app args.
     * @returns The mock application call.
     */
    function pledgeCall(app = campaignApp(), sender = ctx.defaultSender, selector = PLEDGE_SELECTOR, argCount = 2) {
      const args = [selector, dummyBytes].slice(0, argCount)
      return ctx.any.txn.applicationCall({ appId: app, sender, appArgs: args })
    }

    test('rejects a zero amount', () => {
      const vault = createVault()
      expect(() => {
        vault.credit(campaignApp(), 0)
      }).toThrow('pledge must be greater than zero')
    })

    test('rejects a first touch the offline ledger cannot register (covered on LocalNet)', () => {
      // A valid pledge precedes this call, but the Registry inner call's log cannot be emulated offline; the real gate runs on LocalNet.
      const vault = createVault()
      const caller = ctx.defaultSender
      const app = campaignApp()
      ctx.txn
        .createScope(
          [
            ctx.any.txn.payment({ sender: caller, receiver: vaultAccount(vault), amount: 1000 }),
            pledgeCall(app, caller),
            ctx.any.txn.applicationCall({ appId: vault, sender: caller }),
          ],
          2,
        )
        .execute(() => {
          expect(() => {
            vault.credit(app, 1000)
          }).toThrow('campaign not registered')
        })
    })

    test('rejects a credit without a preceding pledge', () => {
      const vault = createVault()
      const caller = ctx.defaultSender
      ctx.txn
        .createScope(
          [
            ctx.any.txn.payment({ sender: caller, receiver: vaultAccount(vault), amount: 1000 }),
            ctx.any.txn.applicationCall({ appId: vault, sender: caller }),
          ],
          1,
        )
        .execute(() => {
          expect(() => {
            vault.credit(campaignApp(), 1000)
          }).toThrow('credit must follow pledge')
        })
    })

    test('rejects a credit whose preceding pledge is for another campaign', () => {
      const vault = createVault()
      const caller = ctx.defaultSender
      const app = campaignApp()
      const other = ctx.any.application({ applicationId: CAMPAIGN_APP_ID + 1 })
      ctx.txn
        .createScope(
          [
            ctx.any.txn.payment({ sender: caller, receiver: vaultAccount(vault), amount: 1000 }),
            pledgeCall(other, caller),
            ctx.any.txn.applicationCall({ appId: vault, sender: caller }),
          ],
          2,
        )
        .execute(() => {
          expect(() => {
            vault.credit(app, 1000)
          }).toThrow('credit pledge app mismatch')
        })
    })

    test('rejects a credit whose preceding pledge is from another sender', () => {
      const vault = createVault()
      const caller = ctx.defaultSender
      const other = ctx.any.account()
      const app = campaignApp()
      ctx.txn
        .createScope(
          [
            ctx.any.txn.payment({ sender: caller, receiver: vaultAccount(vault), amount: 1000 }),
            pledgeCall(app, other),
            ctx.any.txn.applicationCall({ appId: vault, sender: caller }),
          ],
          2,
        )
        .execute(() => {
          expect(() => {
            vault.credit(app, 1000)
          }).toThrow('credit pledge sender mismatch')
        })
    })

    test('rejects a malformed pledge call', () => {
      const vault = createVault()
      const caller = ctx.defaultSender
      const app = campaignApp()
      const cases = [
        { selector: PLEDGE_SELECTOR, argCount: 1, expected: 'credit pledge args mismatch' },
        { selector: Bytes.fromHex('00000000'), argCount: 2, expected: 'credit pledge selector mismatch' },
      ]
      for (const { selector, argCount, expected } of cases) {
        ctx.txn
          .createScope(
            [
              ctx.any.txn.payment({ sender: caller, receiver: vaultAccount(vault), amount: 1000 }),
              pledgeCall(app, caller, selector, argCount),
              ctx.any.txn.applicationCall({ appId: vault, sender: caller }),
            ],
            2,
          )
          .execute(() => {
            expect(() => {
              vault.credit(app, 1000)
            }).toThrow(expected)
          })
      }
    })

    test('rejects a ClearState pledge call', () => {
      const vault = createVault()
      const caller = ctx.defaultSender
      const app = campaignApp()
      const pledge = ctx.any.txn.applicationCall({
        appId: app,
        sender: caller,
        onCompletion: OnCompleteAction.ClearState,
        appArgs: [PLEDGE_SELECTOR, dummyBytes],
      })
      ctx.txn
        .createScope(
          [
            ctx.any.txn.payment({ sender: caller, receiver: vaultAccount(vault), amount: 1000 }),
            pledge,
            ctx.any.txn.applicationCall({ appId: vault, sender: caller }),
          ],
          2,
        )
        .execute(() => {
          expect(() => {
            vault.credit(app, 1000)
          }).toThrow('credit pledge must be a NoOp call')
        })
    })

    test('rejects a box that is not open', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 0, root: ZERO_ROOT_HEX, n: 1, status: FAILED, settledAt: 500 })
      const caller = ctx.defaultSender
      const app = campaignApp()
      ctx.txn
        .createScope(
          [
            ctx.any.txn.payment({ sender: caller, receiver: vaultAccount(vault), amount: 1000 }),
            pledgeCall(app, caller),
            ctx.any.txn.applicationCall({ appId: vault, sender: caller }),
          ],
          2,
        )
        .execute(() => {
          expect(() => {
            vault.credit(app, 1000)
          }).toThrow('campaign is not open')
        })
    })

    test('rejects a group without a matching payment', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 0, root: ZERO_ROOT_HEX, n: 1, status: OPEN, settledAt: 0 })
      const caller = ctx.defaultSender
      const other = ctx.any.account()
      const app = campaignApp()
      ctx.txn
        .createScope(
          [
            ctx.any.txn.payment({ sender: other, receiver: vaultAccount(vault), amount: 500 }),
            pledgeCall(app, caller),
            ctx.any.txn.applicationCall({ appId: vault, sender: caller }),
          ],
          2,
        )
        .execute(() => {
          expect(() => {
            vault.credit(app, 500)
          }).toThrow('matching payment not found in group')
        })
    })

    test('rejects a non-payment immediately before the pledge', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 0, root: ZERO_ROOT_HEX, n: 1, status: OPEN, settledAt: 0 })
      const caller = ctx.defaultSender
      const app = campaignApp()
      ctx.txn
        .createScope(
          [
            ctx.any.txn.applicationCall({ appId: vault, sender: caller }),
            pledgeCall(app, caller),
            ctx.any.txn.applicationCall({ appId: vault, sender: caller }),
          ],
          2,
        )
        .execute(() => {
          expect(() => {
            // The offline emulator reports the typed gtxn cast rejection directly; compiled TEAL asserts transaction type is pay.
            vault.credit(app, 500)
          }).toThrow('Invalid transaction type: 6')
        })
    })

    test('rejects a payment to the wrong receiver', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 0, root: ZERO_ROOT_HEX, n: 1, status: OPEN, settledAt: 0 })
      const caller = ctx.defaultSender
      const app = campaignApp()
      ctx.txn
        .createScope(
          [
            ctx.any.txn.payment({ sender: caller, receiver: caller, amount: 500 }),
            pledgeCall(app, caller),
            ctx.any.txn.applicationCall({ appId: vault, sender: caller }),
          ],
          2,
        )
        .execute(() => {
          expect(() => {
            vault.credit(app, 500)
          }).toThrow('matching payment not found in group')
        })
    })

    test('rejects a payment with the wrong amount', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 0, root: ZERO_ROOT_HEX, n: 1, status: OPEN, settledAt: 0 })
      const caller = ctx.defaultSender
      const app = campaignApp()
      ctx.txn
        .createScope(
          [
            ctx.any.txn.payment({ sender: caller, receiver: vaultAccount(vault), amount: 400 }),
            pledgeCall(app, caller),
            ctx.any.txn.applicationCall({ appId: vault, sender: caller }),
          ],
          2,
        )
        .execute(() => {
          expect(() => {
            vault.credit(app, 500)
          }).toThrow('matching payment not found in group')
        })
    })

    test('rejects a payment that closes the sender account', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 0, root: ZERO_ROOT_HEX, n: 1, status: OPEN, settledAt: 0 })
      const caller = ctx.defaultSender
      const app = campaignApp()
      ctx.txn
        .createScope(
          [
            ctx.any.txn.payment({ sender: caller, receiver: vaultAccount(vault), amount: 500, closeRemainderTo: vaultAccount(vault) }),
            pledgeCall(app, caller),
            ctx.any.txn.applicationCall({ appId: vault, sender: caller }),
          ],
          2,
        )
        .execute(() => {
          expect(() => {
            vault.credit(app, 500)
          }).toThrow('payment must not close')
        })
    })

    test('rejects a payment that rekeys the sender', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 0, root: ZERO_ROOT_HEX, n: 1, status: OPEN, settledAt: 0 })
      const caller = ctx.defaultSender
      const app = campaignApp()
      ctx.txn
        .createScope(
          [
            ctx.any.txn.payment({ sender: caller, receiver: vaultAccount(vault), amount: 500, rekeyTo: ctx.any.account() }),
            pledgeCall(app, caller),
            ctx.any.txn.applicationCall({ appId: vault, sender: caller }),
          ],
          2,
        )
        .execute(() => {
          expect(() => {
            vault.credit(app, 500)
          }).toThrow('payment must not rekey')
        })
    })

    test('rejects a credit that is not final', () => {
      const vault = createVault()
      const caller = ctx.defaultSender
      const app = campaignApp()
      const group = [
        ctx.any.txn.payment({ sender: caller, receiver: vaultAccount(vault), amount: 500 }),
        pledgeCall(app, caller),
        ctx.any.txn.applicationCall({ appId: vault, sender: caller }),
        ctx.any.txn.applicationCall({ appId: vault, sender: caller }),
      ]
      ctx.txn.createScope(group, 2).execute(() => {
        expect(() => {
          vault.credit(app, 500)
        }).toThrow('credit must be the final transaction in the group')
      })
    })

    test('records the inflow on an existing box', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 200, root: ZERO_ROOT_HEX, n: 1, status: OPEN, settledAt: 0 })
      const caller = ctx.any.account()
      const app = campaignApp()
      ctx.txn
        .createScope(
          [
            ctx.any.txn.payment({ sender: caller, receiver: vaultAccount(vault), amount: 500 }),
            pledgeCall(app, caller),
            ctx.any.txn.applicationCall({ appId: vault, sender: caller }),
          ],
          2,
        )
        .execute(() => {
          vault.credit(app, 500)
        })

      const box = readBox(vault, CAMPAIGN_APP_ID)
      expect(box.paidIn).toStrictEqual(1500n)
      expect(box.paidOut).toStrictEqual(200n)
      expect(box.status).toStrictEqual(OPEN)
      expect(toExternalValue(vault.totalLiability.value)).toStrictEqual(1300)
    })

    test('rejects a first touch that would overflow totalLiability', () => {
      const vault = createVault()
      vault.totalLiability.value = Uint64(MAX_UINT64 - 500n)
      const caller = ctx.defaultSender
      const app = campaignApp()
      ctx.txn
        .createScope(
          [
            ctx.any.txn.payment({ sender: caller, receiver: vaultAccount(vault), amount: 1000 }),
            pledgeCall(app, caller),
            ctx.any.txn.applicationCall({ appId: vault, sender: caller }),
          ],
          2,
        )
        .execute(() => {
          expect(() => {
            vault.credit(app, 1000)
          }).toThrow('totalLiability overflow')
        })

      expect(toExternalValue(vault.totalLiability.value)).toStrictEqual(MAX_UINT64 - 500n)
    })

    test('rejects an existing-box inflow that would overflow totalLiability', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 0, root: ZERO_ROOT_HEX, n: 1, status: OPEN, settledAt: 0 })
      vault.totalLiability.value = Uint64(MAX_UINT64 - 500n)
      const caller = ctx.any.account()
      const app = campaignApp()
      ctx.txn
        .createScope(
          [
            ctx.any.txn.payment({ sender: caller, receiver: vaultAccount(vault), amount: 1000 }),
            pledgeCall(app, caller),
            ctx.any.txn.applicationCall({ appId: vault, sender: caller }),
          ],
          2,
        )
        .execute(() => {
          expect(() => {
            vault.credit(app, 1000)
          }).toThrow('totalLiability overflow')
        })

      expect(readBox(vault, CAMPAIGN_APP_ID).paidIn).toStrictEqual(1000n)
      expect(toExternalValue(vault.totalLiability.value)).toStrictEqual(MAX_UINT64 - 500n)
    })

    test('rejects an inflow that would overflow paidIn', () => {
      const vault = createVault()
      const paidIn = MAX_UINT64 - 500n
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn, paidOut: 0, root: ZERO_ROOT_HEX, n: 1, status: OPEN, settledAt: 0 })
      vault.totalLiability.value = Uint64(0)
      const caller = ctx.any.account()
      const app = campaignApp()
      ctx.txn
        .createScope(
          [
            ctx.any.txn.payment({ sender: caller, receiver: vaultAccount(vault), amount: 1000 }),
            pledgeCall(app, caller),
            ctx.any.txn.applicationCall({ appId: vault, sender: caller }),
          ],
          2,
        )
        .execute(() => {
          expect(() => {
            vault.credit(app, 1000)
          }).toThrow('paidIn overflow')
        })

      expect(readBox(vault, CAMPAIGN_APP_ID).paidIn).toStrictEqual(paidIn)
    })
  })

  describe('payBack', () => {
    test('rejects a caller that is not the campaign app', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 0, root: ZERO_ROOT_HEX, n: 1, status: OPEN, settledAt: 0 })
      const stranger = ctx.any.account()
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: stranger })]).execute(() => {
        expect(() => {
          vault.payBack(campaignApp(), stranger, 100)
        }).toThrow('not the campaign app')
      })
    })

    test('rejects an unknown campaign', () => {
      const vault = createVault()
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: campaignAppAccount(999) })]).execute(() => {
        expect(() => {
          vault.payBack(ctx.any.application({ applicationId: 999 }), ctx.defaultSender, 100)
        }).toThrow('unknown campaign')
      })
    })

    test('rejects a box that is not open', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 0, root: ZERO_ROOT_HEX, n: 1, status: FAILED, settledAt: 500 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: campaignAppAccount() })]).execute(() => {
        expect(() => {
          vault.payBack(campaignApp(), ctx.defaultSender, 100)
        }).toThrow('campaign is not open')
      })
    })

    test('rejects a zero amount', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 0, root: ZERO_ROOT_HEX, n: 1, status: OPEN, settledAt: 0 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: campaignAppAccount() })]).execute(() => {
        expect(() => {
          vault.payBack(campaignApp(), ctx.defaultSender, 0)
        }).toThrow('nothing to pay back')
      })
    })

    test('rejects a payout above verified inflows', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 900, root: ZERO_ROOT_HEX, n: 1, status: OPEN, settledAt: 0 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: campaignAppAccount() })]).execute(() => {
        expect(() => {
          vault.payBack(campaignApp(), ctx.defaultSender, 200)
        }).toThrow('insufficient campaign balance')
      })
    })

    test('pays the backer and records the outflow when called by the campaign app', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 200, root: ZERO_ROOT_HEX, n: 1, status: OPEN, settledAt: 0 })
      const backer = ctx.any.account()
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: campaignAppAccount() })]).execute(() => {
        vault.payBack(campaignApp(), backer, 300)
      })

      const box = readBox(vault, CAMPAIGN_APP_ID)
      expect(box.paidOut).toStrictEqual(500n)
      expect(toExternalValue(vault.totalLiability.value)).toStrictEqual(500)
      const payout = ctx.txn.lastGroup.lastItxnGroup().getPaymentInnerTxn()
      expect(payout.receiver).toStrictEqual(backer)
      expect(toExternalValue(payout.amount)).toStrictEqual(300)
    })
  })

  describe('payClaim', () => {
    test('rejects a caller that is not the campaign app', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 0, root: ZERO_ROOT_HEX, n: 1, status: OPEN, settledAt: 0 })
      const stranger = ctx.any.account()
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: stranger })]).execute(() => {
        expect(() => {
          vault.payClaim(campaignApp())
        }).toThrow('not the campaign app')
      })
    })

    test('rejects an unknown campaign', () => {
      const vault = createVault()
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: campaignAppAccount(999) })]).execute(() => {
        expect(() => {
          vault.payClaim(ctx.any.application({ applicationId: 999 }))
        }).toThrow('unknown campaign')
      })
    })

    test('rejects an already settled box', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 1000, root: ZERO_ROOT_HEX, n: 1, status: CLAIMED, settledAt: 0 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: campaignAppAccount() })]).execute(() => {
        expect(() => {
          vault.payClaim(campaignApp())
        }).toThrow('campaign is not open')
      })
    })

    test('rejects an empty payout', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 1000, root: ZERO_ROOT_HEX, n: 1, status: OPEN, settledAt: 0 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: campaignAppAccount() })]).execute(() => {
        expect(() => {
          vault.payClaim(campaignApp())
        }).toThrow('nothing to claim')
      })
    })

    test('pays the derived payout to the creator and flips to claimed', () => {
      const vault = createVault()
      const creator = ctx.any.account()
      const app = ctx.any.application({ applicationId: CAMPAIGN_APP_ID, creator })
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 200, root: ZERO_ROOT_HEX, n: 1, status: OPEN, settledAt: 0 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: campaignAppAccount() })]).execute(() => {
        vault.payClaim(app)
      })

      const box = readBox(vault, CAMPAIGN_APP_ID)
      expect(box.status).toStrictEqual(CLAIMED)
      expect(box.paidOut).toStrictEqual(1000n)
      expect(toExternalValue(vault.totalLiability.value)).toStrictEqual(0)
      const payout = ctx.txn.lastGroup.lastItxnGroup().getPaymentInnerTxn()
      expect(payout.receiver).toStrictEqual(creator)
      expect(toExternalValue(payout.amount)).toStrictEqual(800)
    })
  })

  describe('settle', () => {
    const ROOT = '11'.repeat(32)

    test('rejects a caller that is not the campaign app', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 0, root: ZERO_ROOT_HEX, n: 1, status: OPEN, settledAt: 0 })
      const stranger = ctx.any.account()
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: stranger })]).execute(() => {
        expect(() => {
          vault.settle(campaignApp(), Bytes(Buffer.from(ROOT, 'hex')), 1)
        }).toThrow('not the campaign app')
      })
    })

    test('ignores an unknown campaign (no-op)', () => {
      const vault = createVault()
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: campaignAppAccount() })]).execute(() => {
        vault.settle(ctx.any.application({ applicationId: 999 }), Bytes(Buffer.from(ROOT, 'hex')), 1)
      })

      expect(vault.campaignBox(999).exists).toStrictEqual(false)
    })

    test('rejects a malformed root', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 0, root: ZERO_ROOT_HEX, n: 1, status: OPEN, settledAt: 0 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: campaignAppAccount() })]).execute(() => {
        expect(() => {
          vault.settle(campaignApp(), Bytes(Buffer.from('11', 'hex')), 1)
        }).toThrow('bad root length')
      })
    })

    test('rejects an n above the tree cap', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 0, root: ZERO_ROOT_HEX, n: 1, status: OPEN, settledAt: 0 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: campaignAppAccount() })]).execute(() => {
        expect(() => {
          vault.settle(campaignApp(), Bytes(Buffer.from(ROOT, 'hex')), Number(MAX_TREE_SIZE) + 1)
        }).toThrow('n above maximum')
      })
    })

    test('writes root, n, and settledAt while flipping an open box to failed', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 200, root: ZERO_ROOT_HEX, n: 0, status: OPEN, settledAt: 0 })
      ctx.ledger.patchGlobalData({ latestTimestamp: 5_000 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: campaignAppAccount() })]).execute(() => {
        vault.settle(campaignApp(), Bytes(Buffer.from(ROOT, 'hex')), Number(MAX_TREE_SIZE))
      })

      const box = readBox(vault, CAMPAIGN_APP_ID)
      expect(box.root).toStrictEqual(ROOT)
      expect(box.n).toStrictEqual(MAX_TREE_SIZE)
      expect(box.status).toStrictEqual(FAILED)
      expect(box.settledAt).toStrictEqual(5_000n)
      expect(box.paidIn).toStrictEqual(1000n)
      expect(box.paidOut).toStrictEqual(200n)
    })

    test('is a no-op on an already failed box', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 200, root: ROOT, n: 3, status: FAILED, settledAt: 500 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: campaignAppAccount() })]).execute(() => {
        vault.settle(campaignApp(), Bytes(Buffer.from(ZERO_ROOT_HEX, 'hex')), 9)
      })

      const box = readBox(vault, CAMPAIGN_APP_ID)
      expect(box.root).toStrictEqual(ROOT)
      expect(box.n).toStrictEqual(3n)
      expect(box.settledAt).toStrictEqual(500n)
    })

    test('deletes an open box immediately when paidIn equals paidOut', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 1000, root: ZERO_ROOT_HEX, n: 1, status: OPEN, settledAt: 0 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: campaignAppAccount() })]).execute(() => {
        vault.settle(campaignApp(), Bytes(Buffer.from(ROOT, 'hex')), 1)
      })

      expect(vault.campaignBox(CAMPAIGN_APP_ID).exists).toStrictEqual(false)
    })

    test('deletes a failed box immediately when paidIn equals paidOut', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 1000, root: ROOT, n: 1, status: FAILED, settledAt: 500 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: campaignAppAccount() })]).execute(() => {
        vault.settle(campaignApp(), Bytes(Buffer.from(ZERO_ROOT_HEX, 'hex')), 1)
      })

      expect(vault.campaignBox(CAMPAIGN_APP_ID).exists).toStrictEqual(false)
    })

    test('rejects a claimed box', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 1000, root: ROOT, n: 1, status: CLAIMED, settledAt: 0 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: campaignAppAccount() })]).execute(() => {
        expect(() => {
          vault.settle(campaignApp(), Bytes(Buffer.from(ROOT, 'hex')), 1)
        }).toThrow('already claimed')
      })
    })
  })

  describe('settleOpen', () => {
    test('rejects an unknown campaign', () => {
      const vault = createVault()
      expect(() => {
        vault.settleOpen(ctx.any.application({ applicationId: 999 }))
      }).toThrow('unknown campaign')
    })

    test('rejects a box that is not open', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 200, root: ZERO_ROOT_HEX, n: 1, status: FAILED, settledAt: 500 })
      expect(() => {
        vault.settleOpen(campaignApp())
      }).toThrow('campaign is not open')
    })

    test('rejects an already claimed campaign', () => {
      const vault = createVault()
      const { app, id } = foreignCampaign(vault, {
        status: CAMPAIGN_CLAIMED,
        raised: 1000,
        goal: 1000,
        deadline: 100,
        root: ZERO_ROOT_HEX,
        n: 1,
      })
      writeBox(vault, id, { paidIn: 1000, paidOut: 200, root: ZERO_ROOT_HEX, n: 1, status: OPEN, settledAt: 0 })
      ctx.ledger.patchGlobalData({ latestTimestamp: 500 })
      expect(() => {
        vault.settleOpen(app)
      }).toThrow('campaign already claimed')
    })

    test('rejects an invalid campaign status', () => {
      const vault = createVault()
      const { app, id } = foreignCampaign(vault, { status: 3, raised: 1000, goal: 1000, deadline: 100, root: ZERO_ROOT_HEX, n: 1 })
      writeBox(vault, id, { paidIn: 1000, paidOut: 200, root: ZERO_ROOT_HEX, n: 1, status: OPEN, settledAt: 0 })
      ctx.ledger.patchGlobalData({ latestTimestamp: 500 })
      expect(() => {
        vault.settleOpen(app)
      }).toThrow('invalid campaign status')
    })

    test('rejects a campaign n above the tree cap', () => {
      const vault = createVault()
      const { app, id } = foreignCampaign(vault, {
        status: CAMPAIGN_OPEN,
        raised: 800,
        goal: 1000,
        deadline: 5_000,
        root: ZERO_ROOT_HEX,
        n: Number(MAX_TREE_SIZE) + 1,
      })
      writeBox(vault, id, { paidIn: 1000, paidOut: 200, root: ZERO_ROOT_HEX, n: 0, status: OPEN, settledAt: 0 })
      ctx.ledger.patchGlobalData({ latestTimestamp: 500 })
      expect(() => {
        vault.settleOpen(app)
      }).toThrow('n above maximum')
    })

    test('rejects a campaign before its deadline', () => {
      const vault = createVault()
      const { app, id } = foreignCampaign(vault, {
        status: CAMPAIGN_OPEN,
        raised: 500,
        goal: 1000,
        deadline: 5_000,
        root: ZERO_ROOT_HEX,
        n: 1,
      })
      writeBox(vault, id, { paidIn: 1000, paidOut: 200, root: ZERO_ROOT_HEX, n: 1, status: OPEN, settledAt: 0 })
      ctx.ledger.patchGlobalData({ latestTimestamp: 500 })
      expect(() => {
        vault.settleOpen(app)
      }).toThrow('deadline has not passed')
    })

    test('settles a cap-saturated campaign before the deadline', () => {
      const vault = createVault()
      const root = '22'.repeat(32)
      const { app, id } = foreignCampaign(vault, {
        status: CAMPAIGN_OPEN,
        raised: 800,
        goal: 1000,
        deadline: 5_000,
        root,
        n: Number(MAX_TREE_SIZE),
      })
      writeBox(vault, id, { paidIn: 1000, paidOut: 200, root: ZERO_ROOT_HEX, n: 0, status: OPEN, settledAt: 0 })
      ctx.ledger.patchGlobalData({ latestTimestamp: 500 })
      vault.settleOpen(app)

      const box = readBox(vault, id)
      expect(box.root).toStrictEqual(root)
      expect(box.n).toStrictEqual(MAX_TREE_SIZE)
      expect(box.status).toStrictEqual(FAILED)
      expect(box.settledAt).toStrictEqual(500n)
    })

    test('deletes the box immediately when paidIn equals paidOut', () => {
      const vault = createVault()
      const { app, id } = foreignCampaign(vault, {
        status: CAMPAIGN_OPEN,
        raised: 0,
        goal: 1000,
        deadline: 100,
        root: ZERO_ROOT_HEX,
        n: 1,
      })
      writeBox(vault, id, { paidIn: 500, paidOut: 500, root: ZERO_ROOT_HEX, n: 0, status: OPEN, settledAt: 0 })
      ctx.ledger.patchGlobalData({ latestTimestamp: 500 })
      vault.settleOpen(app)

      expect(vault.campaignBox(id).exists).toStrictEqual(false)
      expect(vault.totalLiability.value).toStrictEqual(0)
      expect(() => {
        vault.finalize(app)
      }).toThrow('unknown campaign')
    })

    test('rejects a cap-saturated campaign that reached its goal', () => {
      const vault = createVault()
      const { app, id } = foreignCampaign(vault, {
        status: CAMPAIGN_OPEN,
        raised: 1000,
        goal: 1000,
        deadline: 5_000,
        root: ZERO_ROOT_HEX,
        n: Number(MAX_TREE_SIZE),
      })
      writeBox(vault, id, { paidIn: 1000, paidOut: 200, root: ZERO_ROOT_HEX, n: 0, status: OPEN, settledAt: 0 })
      ctx.ledger.patchGlobalData({ latestTimestamp: 500 })
      expect(() => {
        vault.settleOpen(app)
      }).toThrow('goal was reached')
    })

    test('rejects a campaign that reached its goal', () => {
      const vault = createVault()
      const { app, id } = foreignCampaign(vault, {
        status: CAMPAIGN_OPEN,
        raised: 1000,
        goal: 1000,
        deadline: 100,
        root: ZERO_ROOT_HEX,
        n: 1,
      })
      writeBox(vault, id, { paidIn: 1000, paidOut: 200, root: ZERO_ROOT_HEX, n: 1, status: OPEN, settledAt: 0 })
      ctx.ledger.patchGlobalData({ latestTimestamp: 500 })
      expect(() => {
        vault.settleOpen(app)
      }).toThrow('goal was reached')
    })

    test('rejects a campaign bound to another vault', () => {
      const vault = createVault()
      const otherVault = createVault(ctx.defaultSender, MIN_REFUND_WINDOW_SECONDS, REGISTRY_APP_ID + 1)
      const { app, id } = foreignCampaign(otherVault, {
        status: CAMPAIGN_FAILED,
        raised: 800,
        goal: 1000,
        deadline: 100,
        root: ZERO_ROOT_HEX,
        n: 4,
      })
      writeBox(vault, id, { paidIn: 1000, paidOut: 200, root: ZERO_ROOT_HEX, n: 0, status: OPEN, settledAt: 0 })
      ctx.ledger.patchGlobalData({ latestTimestamp: 500 })
      expect(() => {
        vault.settleOpen(app)
      }).toThrow('campaign vault mismatch')
    })

    test('rejects a non-32-byte root', () => {
      const vault = createVault()
      const { app, id } = foreignCampaign(vault, {
        status: CAMPAIGN_FAILED,
        raised: 800,
        goal: 1000,
        deadline: 100,
        root: '22'.repeat(31),
        n: 4,
      })
      writeBox(vault, id, { paidIn: 1000, paidOut: 200, root: ZERO_ROOT_HEX, n: 0, status: OPEN, settledAt: 0 })
      ctx.ledger.patchGlobalData({ latestTimestamp: 500 })
      expect(() => {
        vault.settleOpen(app)
      }).toThrow('bad root length')
    })

    test('settles a failed campaign from its live global state', () => {
      const vault = createVault()
      const root = '22'.repeat(32)
      const { app, id } = foreignCampaign(vault, { status: CAMPAIGN_FAILED, raised: 800, goal: 1000, deadline: 100, root, n: 4 })
      writeBox(vault, id, { paidIn: 1000, paidOut: 200, root: ZERO_ROOT_HEX, n: 0, status: OPEN, settledAt: 0 })
      ctx.ledger.patchGlobalData({ latestTimestamp: 500 })
      vault.settleOpen(app)

      const box = readBox(vault, id)
      expect(box.root).toStrictEqual(root)
      expect(box.n).toStrictEqual(4n)
      expect(box.status).toStrictEqual(FAILED)
      expect(box.settledAt).toStrictEqual(500n)
    })
  })

  describe('refund', () => {
    const AMOUNT = 1_000_000

    /**
     * Hex of an account's 32-byte address.
     *
     * @param account The account.
     * @returns Lowercase hex.
     */
    function accountHex(account: Account): string {
      // eslint-disable-next-line no-restricted-syntax, @typescript-eslint/no-unsafe-type-assertion -- Puya `bytes` is string-branded statically but Uint8Array at runtime.
      return Buffer.from(toExternalValue(account.bytes as unknown as bytes)).toString('hex')
    }

    /**
     * Build a pledge tree in the oracle and mirror it into a failed box (paid in full, nothing paid out).
     *
     * @param vault The vault contract.
     * @param settledAt Settlement timestamp for the mirrored box.
     * @param pledgeCount Number of equal pledges (fresh backer per position).
     * @returns The backer accounts (positions built in order) and their pledge TxIDs.
     */
    function failedBoxWithTree(vault: ClaimsVault, settledAt: number, pledgeCount = 3): { backers: Account[]; txids: string[] } {
      const backers: Account[] = []
      const txids: string[] = []
      for (let i = 0; i < pledgeCount; i = i + 1) {
        const backer = ctx.any.account()
        backers.push(backer)
        const pay = ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(vault), amount: AMOUNT })
        const txid = Buffer.from(toExternalValue(pay.txnId)).toString('hex')
        txids.push(txid)
        oracle.append(accountHex(backer), BigInt(AMOUNT), txid)
      }
      const state = oracle.state()
      writeBox(vault, CAMPAIGN_APP_ID, {
        paidIn: state.raised,
        paidOut: 0,
        root: state.root,
        n: state.n,
        status: FAILED,
        settledAt,
      })
      return { backers, txids }
    }

    test('rejects an unknown campaign', () => {
      const vault = createVault()
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: ctx.defaultSender })]).execute(() => {
        expect(() => {
          vault.refund(ctx.any.application({ applicationId: 999 }), 0, 100, Bytes(Buffer.alloc(32)), Bytes(new Uint8Array()))
        }).toThrow('unknown campaign')
      })
    })

    test('rejects a box that is not failed', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 0, root: ZERO_ROOT_HEX, n: 1, status: OPEN, settledAt: 0 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: ctx.defaultSender })]).execute(() => {
        expect(() => {
          vault.refund(campaignApp(), 0, 100, Bytes(Buffer.alloc(32)), Bytes(new Uint8Array()))
        }).toThrow('campaign is not refundable')
      })
    })

    test('allows a refund on the exact final second of the window', () => {
      const vault = createVault()
      const { backers, txids } = failedBoxWithTree(vault, 100, 1)
      const txid = txids[0] ?? ''
      const backer = backers[0] ?? ctx.defaultSender
      ctx.ledger.patchGlobalData({ latestTimestamp: 100 + MIN_REFUND_WINDOW_SECONDS })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: backer })]).execute(() => {
        vault.refund(campaignApp(), 0, AMOUNT, Bytes(Buffer.from(txid, 'hex')), Bytes(oracle.pathBlob(0)))
      })

      const box = readBox(vault, CAMPAIGN_APP_ID)
      expect(box.paidOut).toStrictEqual(BigInt(AMOUNT))
      expect(toExternalValue(vault.totalLiability.value)).toStrictEqual(0)
    })

    test('rejects a refund after the window closes', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 0, root: ZERO_ROOT_HEX, n: 1, status: FAILED, settledAt: 100 })
      ctx.ledger.patchGlobalData({ latestTimestamp: 100 + MIN_REFUND_WINDOW_SECONDS + 1 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: ctx.defaultSender })]).execute(() => {
        expect(() => {
          vault.refund(campaignApp(), 0, 100, Bytes(Buffer.alloc(32)), Bytes(new Uint8Array()))
        }).toThrow('refund window closed')
      })
    })

    test('rejects an unknown position', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 0, root: ZERO_ROOT_HEX, n: 1, status: FAILED, settledAt: 100 })
      ctx.ledger.patchGlobalData({ latestTimestamp: 200 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: ctx.defaultSender })]).execute(() => {
        expect(() => {
          vault.refund(campaignApp(), 7, 100, Bytes(Buffer.alloc(32)), Bytes(new Uint8Array()))
        }).toThrow('unknown position')
      })
    })

    test('rejects a malformed txid', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 0, root: ZERO_ROOT_HEX, n: 1, status: FAILED, settledAt: 100 })
      ctx.ledger.patchGlobalData({ latestTimestamp: 200 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: ctx.defaultSender })]).execute(() => {
        expect(() => {
          vault.refund(campaignApp(), 0, 100, Bytes(Buffer.alloc(16)), Bytes(new Uint8Array()))
        }).toThrow('bad txid length')
      })
    })

    test('rejects a malformed path', () => {
      const vault = createVault()
      failedBoxWithTree(vault, 100)
      ctx.ledger.patchGlobalData({ latestTimestamp: 200 })
      const caller = ctx.defaultSender
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: caller })]).execute(() => {
        expect(() => {
          vault.refund(campaignApp(), 0, AMOUNT, Bytes(Buffer.alloc(32)), Bytes(new Uint8Array()))
        }).toThrow('bad path length')
      })
    })

    test('rejects an oversized path', () => {
      const vault = createVault()
      failedBoxWithTree(vault, 100)
      ctx.ledger.patchGlobalData({ latestTimestamp: 200 })
      const caller = ctx.defaultSender
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: caller })]).execute(() => {
        expect(() => {
          vault.refund(campaignApp(), 0, AMOUNT, Bytes(Buffer.alloc(32)), Bytes(Buffer.alloc((MAX_PATH_ELEMENTS + 1) * 32)))
        }).toThrow('bad path length')
      })
    })

    test('rejects a proof that does not match the stored root', () => {
      const vault = createVault()
      failedBoxWithTree(vault, 100)
      ctx.ledger.patchGlobalData({ latestTimestamp: 200 })
      const caller = ctx.any.account()
      const blob = oracle.pathBlob(0)
      // Corrupt one path byte: the recombined root no longer matches.
      blob[0] = blob[0] === 0 ? 1 : 0
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: caller })]).execute(() => {
        expect(() => {
          vault.refund(campaignApp(), 0, AMOUNT, Bytes(Buffer.alloc(32)), Bytes(blob))
        }).toThrow('proof does not match root')
      })
    })

    test('rejects a payout above verified inflows', () => {
      const vault = createVault()
      const { backers, txids } = failedBoxWithTree(vault, 100)
      const txid = txids[0] ?? ''
      const backer = backers[0] ?? ctx.defaultSender
      // Shrink the box's paidIn below the leaf amount: the proof verifies, the guard must not.
      const box = readBox(vault, CAMPAIGN_APP_ID)
      writeBox(vault, CAMPAIGN_APP_ID, {
        paidIn: AMOUNT - 1,
        paidOut: 0,
        root: box.root,
        n: Number(box.n),
        status: FAILED,
        settledAt: 100,
      })
      ctx.ledger.patchGlobalData({ latestTimestamp: 200 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: backer })]).execute(() => {
        expect(() => {
          vault.refund(campaignApp(), 0, AMOUNT, Bytes(Buffer.from(txid, 'hex')), Bytes(oracle.pathBlob(0)))
        }).toThrow('insufficient campaign balance')
      })
    })

    test('pays each caller and nulls each leaf in turn (differential, all path shapes)', () => {
      const vault = createVault()
      const { backers, txids } = failedBoxWithTree(vault, 100)
      const app = campaignApp()
      ctx.ledger.patchGlobalData({ latestTimestamp: 200 })

      // k=2: r=0 with a higher peak (hasTop); k=1 and k=0: r=1, c=1; paths are rebuilt from the oracle after every null.
      for (const k of [2, 1, 0]) {
        const txid = txids[k] ?? ''
        const backer = backers[k] ?? ctx.defaultSender
        // eslint-disable-next-line @typescript-eslint/no-loop-func -- the scope executes synchronously before the oracle advances.
        ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: backer })]).execute(() => {
          vault.refund(app, k, AMOUNT, Bytes(Buffer.from(txid, 'hex')), Bytes(oracle.pathBlob(k)))
        })

        const expected = oracle.spend(k, BigInt(AMOUNT))
        const box = readBox(vault, CAMPAIGN_APP_ID)
        expect(box.root).toStrictEqual(expected.root)
      }

      const box = readBox(vault, CAMPAIGN_APP_ID)
      expect(box.paidOut).toStrictEqual(BigInt(3 * AMOUNT))
      expect(toExternalValue(vault.totalLiability.value)).toStrictEqual(0)
      const payout = ctx.txn.lastGroup.lastItxnGroup().getPaymentInnerTxn()
      expect(toExternalValue(payout.amount)).toStrictEqual(AMOUNT)
    })

    test('refunds at N=6 k=0 (even popcount input, r=2, no top)', () => {
      const vault = createVault()
      const { backers, txids } = failedBoxWithTree(vault, 100, 6)
      const txid = txids[0] ?? ''
      const backer = backers[0] ?? ctx.defaultSender
      ctx.ledger.patchGlobalData({ latestTimestamp: 200 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: backer })]).execute(() => {
        vault.refund(campaignApp(), 0, AMOUNT, Bytes(Buffer.from(txid, 'hex')), Bytes(oracle.pathBlob(0)))
      })

      const expected = oracle.spend(0, BigInt(AMOUNT))
      const box = readBox(vault, CAMPAIGN_APP_ID)
      expect(box.root).toStrictEqual(expected.root)
      expect(box.paidOut).toStrictEqual(BigInt(AMOUNT))
    })

    test('refunds at N=524,287 within the 16-inner-transaction limit', () => {
      const vault = createVault()
      const caller = ctx.any.account()
      const txid = 'ab'.repeat(32)
      const bulk = oracle.bulk(MAX_TREE_SIZE, { k: 0, backer: accountHex(caller), amount: BigInt(AMOUNT), txid })
      const bulkPath = bulk.path
      writeBox(vault, CAMPAIGN_APP_ID, {
        paidIn: AMOUNT,
        paidOut: 0,
        root: bulk.root,
        n: Number(MAX_TREE_SIZE),
        status: FAILED,
        settledAt: 100,
      })
      ctx.ledger.patchGlobalData({ latestTimestamp: 200 })
      const blob = Buffer.concat([
        ...bulkPath.siblings.map((s) => Buffer.from(s, 'hex')),
        ...(bulkPath.top === '' ? [] : [Buffer.from(bulkPath.top, 'hex')]),
        ...bulkPath.lower.map((s) => Buffer.from(s, 'hex')),
      ])
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: caller })]).execute(() => {
        vault.refund(campaignApp(), 0, AMOUNT, Bytes(Buffer.from(txid, 'hex')), Bytes(blob))
      })

      // The SDK's zero-headroom bound funds 15 takes; the N=1,023 LocalNet rung proves the prelude leaves at least 487 ops, so the vault requests 14 + its payment inner = 15.
      const required = 250 * (bulkPath.siblings.length + bulkPath.lower.length) + 700
      // The Puya transformer makes `/` integer division in this spec; count the takes with a loop.
      let funded = 0
      while (funded * 670 < required + 12) funded += 1
      let takes = 0
      while (takes * 675 < required + 12 - 487) takes += 1
      expect(funded).toStrictEqual(15)
      expect(takes).toStrictEqual(14)
      expect(takes + 1).toBeLessThanOrEqual(16)
      const box = readBox(vault, CAMPAIGN_APP_ID)
      expect(box.paidOut).toStrictEqual(BigInt(AMOUNT))
    })
  })

  describe('notifyDelete', () => {
    test('rejects a caller that is not the campaign app', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 1000, root: ZERO_ROOT_HEX, n: 1, status: CLAIMED, settledAt: 0 })
      const stranger = ctx.any.account()
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: stranger })]).execute(() => {
        expect(() => {
          vault.notifyDelete(campaignApp())
        }).toThrow('not the campaign app')
      })
    })

    test('is a no-op when the box is already gone', () => {
      const vault = createVault()
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: campaignAppAccount() })]).execute(() => {
        vault.notifyDelete(ctx.any.application({ applicationId: 999 }))
      })
      expect(vault.campaignBox(999).exists).toStrictEqual(false)
    })

    test('rejects a box that is not claimed', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 200, root: ZERO_ROOT_HEX, n: 1, status: OPEN, settledAt: 0 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: campaignAppAccount() })]).execute(() => {
        expect(() => {
          vault.notifyDelete(campaignApp())
        }).toThrow('campaign not claimed')
      })
    })

    test('rejects a box with an outstanding balance', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 200, root: ZERO_ROOT_HEX, n: 1, status: CLAIMED, settledAt: 0 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: campaignAppAccount() })]).execute(() => {
        expect(() => {
          vault.notifyDelete(campaignApp())
        }).toThrow('campaign balance outstanding')
      })
    })

    test('deletes a balanced claimed box when called by the campaign app', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 1000, root: ZERO_ROOT_HEX, n: 1, status: CLAIMED, settledAt: 0 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: campaignAppAccount() })]).execute(() => {
        vault.notifyDelete(campaignApp())
      })

      expect(vault.campaignBox(CAMPAIGN_APP_ID).exists).toStrictEqual(false)
    })
  })

  describe('releaseClaimed', () => {
    test('is a no-op when the box is already gone', () => {
      const vault = createVault()
      vault.releaseClaimed(ctx.any.application({ applicationId: 999 }))
      expect(vault.campaignBox(999).exists).toStrictEqual(false)
    })

    test('rejects a box that is not claimed', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 200, root: ZERO_ROOT_HEX, n: 1, status: OPEN, settledAt: 0 })
      expect(() => {
        vault.releaseClaimed(campaignApp())
      }).toThrow('campaign not claimed')
    })

    test('rejects a box with an outstanding balance', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 200, root: ZERO_ROOT_HEX, n: 1, status: CLAIMED, settledAt: 0 })
      expect(() => {
        vault.releaseClaimed(campaignApp())
      }).toThrow('campaign balance outstanding')
    })

    test('deletes a balanced claimed box permissionlessly', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 1000, root: ZERO_ROOT_HEX, n: 1, status: CLAIMED, settledAt: 0 })
      vault.releaseClaimed(campaignApp())
      expect(vault.campaignBox(CAMPAIGN_APP_ID).exists).toStrictEqual(false)
    })

    test('notifyDelete is a no-op after a permissionless release', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 1000, root: ZERO_ROOT_HEX, n: 1, status: CLAIMED, settledAt: 0 })
      const app = campaignApp()
      vault.releaseClaimed(app)
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: campaignAppAccount() })]).execute(() => {
        vault.notifyDelete(app)
      })
      expect(vault.campaignBox(CAMPAIGN_APP_ID).exists).toStrictEqual(false)
    })
  })

  describe('finalize', () => {
    test('rejects an unknown campaign', () => {
      const vault = createVault()
      expect(() => {
        vault.finalize(ctx.any.application({ applicationId: 999 }))
      }).toThrow('unknown campaign')
    })

    test('rejects a box that is not failed', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 200, root: ZERO_ROOT_HEX, n: 1, status: OPEN, settledAt: 0 })
      expect(() => {
        vault.finalize(campaignApp())
      }).toThrow('campaign is not failed')
    })

    test('rejects finalization while the window is still open', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 200, root: ZERO_ROOT_HEX, n: 1, status: FAILED, settledAt: 100 })
      ctx.ledger.patchGlobalData({ latestTimestamp: 100 + MIN_REFUND_WINDOW_SECONDS - 1 })
      expect(() => {
        vault.finalize(campaignApp())
      }).toThrow('refund window still open')
    })

    test('rejects finalization on the exact final second of the refund window', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 200, root: ZERO_ROOT_HEX, n: 1, status: FAILED, settledAt: 100 })
      ctx.ledger.patchGlobalData({ latestTimestamp: 100 + MIN_REFUND_WINDOW_SECONDS })
      expect(() => {
        vault.finalize(campaignApp())
      }).toThrow('refund window still open')
    })

    test('sweeps the residual and deletes the box once the window closes', () => {
      const sweep = ctx.any.account()
      const vault = createVault(sweep)
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 200, root: ZERO_ROOT_HEX, n: 1, status: FAILED, settledAt: 100 })
      ctx.ledger.patchGlobalData({ latestTimestamp: 100 + MIN_REFUND_WINDOW_SECONDS + 1 })
      vault.finalize(campaignApp())

      expect(vault.campaignBox(CAMPAIGN_APP_ID).exists).toStrictEqual(false)
      expect(toExternalValue(vault.totalLiability.value)).toStrictEqual(0)
      const payout = ctx.txn.lastGroup.lastItxnGroup().getPaymentInnerTxn()
      expect(payout.receiver).toStrictEqual(sweep)
      expect(toExternalValue(payout.amount)).toStrictEqual(800)
    })

    test('deletes a fully paid-out box before the window closes', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 1000, root: ZERO_ROOT_HEX, n: 1, status: FAILED, settledAt: 100 })
      ctx.ledger.patchGlobalData({ latestTimestamp: 100 })
      vault.finalize(campaignApp())

      expect(vault.campaignBox(CAMPAIGN_APP_ID).exists).toStrictEqual(false)
    })

    test('deletes the box without paying when nothing is left', () => {
      const vault = createVault()
      writeBox(vault, CAMPAIGN_APP_ID, { paidIn: 1000, paidOut: 1000, root: ZERO_ROOT_HEX, n: 1, status: FAILED, settledAt: 100 })
      ctx.ledger.patchGlobalData({ latestTimestamp: 100 + MIN_REFUND_WINDOW_SECONDS })
      vault.finalize(campaignApp())

      expect(vault.campaignBox(CAMPAIGN_APP_ID).exists).toStrictEqual(false)
    })
  })

  describe('top-level only', () => {
    test('rejects an inner create', () => {
      const vault = ctx.contract.create(ClaimsVault)
      ctx.ledger.patchGlobalData({ callerApplicationId: 42 })
      expect(() => {
        vault.create(ctx.any.application({ applicationId: REGISTRY_APP_ID }), ctx.defaultSender, MIN_REFUND_WINDOW_SECONDS)
      }).toThrow('must be called from the top level')
    })

    test('rejects an inner credit', () => {
      const vault = createVault()
      ctx.ledger.patchGlobalData({ callerApplicationId: 42 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: ctx.defaultSender })]).execute(() => {
        expect(() => {
          vault.credit(campaignApp(), 1)
        }).toThrow('must be called from the top level')
      })
    })

    test('rejects an inner settleOpen', () => {
      const vault = createVault()
      ctx.ledger.patchGlobalData({ callerApplicationId: 42 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: ctx.defaultSender })]).execute(() => {
        expect(() => {
          vault.settleOpen(campaignApp())
        }).toThrow('must be called from the top level')
      })
    })

    test('rejects an inner refund', () => {
      const vault = createVault()
      ctx.ledger.patchGlobalData({ callerApplicationId: 42 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: ctx.defaultSender })]).execute(() => {
        expect(() => {
          vault.refund(campaignApp(), 0, 1, Bytes(Buffer.alloc(32)), Bytes())
        }).toThrow('must be called from the top level')
      })
    })

    test('rejects an inner releaseClaimed', () => {
      const vault = createVault()
      ctx.ledger.patchGlobalData({ callerApplicationId: 42 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: ctx.defaultSender })]).execute(() => {
        expect(() => {
          vault.releaseClaimed(campaignApp())
        }).toThrow('must be called from the top level')
      })
    })

    test('rejects an inner finalize', () => {
      const vault = createVault()
      ctx.ledger.patchGlobalData({ callerApplicationId: 42 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: vault, sender: ctx.defaultSender })]).execute(() => {
        expect(() => {
          vault.finalize(campaignApp())
        }).toThrow('must be called from the top level')
      })
    })
  })
})

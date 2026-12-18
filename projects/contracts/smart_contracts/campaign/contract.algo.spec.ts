import type { Account, Application, bytes } from '@algorandfoundation/algorand-typescript'
import { Bytes, OnCompleteAction, Uint64 } from '@algorandfoundation/algorand-typescript'
import { TestExecutionContext, toExternalValue } from '@algorandfoundation/algorand-typescript-testing'
import {
  CAMPAIGN_STATUS_CLAIMED,
  CAMPAIGN_STATUS_FAILED,
  CAMPAIGN_STATUS_OPEN,
  MAX_CAMPAIGN_DURATION_SECONDS,
  MAX_CAMPAIGN_LEAD_SECONDS,
  MAX_GOAL_MICRO_ALGOS,
  MAX_PATH_ELEMENTS,
  MAX_PLEDGE_MICRO_ALGOS,
  MAX_TREE_SIZE,
  MAX_UINT64,
  MIN_CAMPAIGN_DURATION_SECONDS,
  MIN_GOAL_MICRO_ALGOS,
  MIN_PLEDGE_MICRO_ALGOS,
  ZERO_ROOT_HEX,
} from '@kasakame/constants'
import algosdk from 'algosdk'
import { beforeEach, describe, expect, test } from 'vitest'
import { ClaimTreeOracle } from '../../test/utils/oracle'
import { ClaimsVault } from '../claimsvault/contract.algo'
import { Campaign } from './contract.algo'

/**
 * Behavioral tests for the Campaign contract (claim-tree design) against the offline AVM emulation and the reference oracle; vault inner calls run on LocalNet.
 */

const GOAL = 10_000_000
const STATUS_OPEN = Number(CAMPAIGN_STATUS_OPEN)
const STATUS_FAILED = Number(CAMPAIGN_STATUS_FAILED)
const STATUS_CLAIMED = Number(CAMPAIGN_STATUS_CLAIMED)
const CREATION_TIME = 1_000
const DEADLINE = CREATION_TIME + MIN_CAMPAIGN_DURATION_SECONDS
const TITLE = Bytes('My first novel')
const METADATA_URI = Bytes('ipfs://QmExample')
const VAULT_APP_ID = 777
const REGISTRY_APP_ID = 7
const VAULT_CREDIT_SELECTOR = Bytes.fromHex('8027a4bb')
const REGISTRY_UNREGISTER_SELECTOR = Bytes.fromHex('5df32277')

describe('Campaign', () => {
  const ctx = new TestExecutionContext()
  let oracle: ClaimTreeOracle

  beforeEach(() => {
    ctx.reset()
    ctx.ledger.patchGlobalData({ latestTimestamp: CREATION_TIME })
    oracle = new ClaimTreeOracle()
  })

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

  /** The vault app stub (inner calls to it succeed as no-ops offline; real routing runs on LocalNet). */
  function vaultApp() {
    return ctx.any.application({ applicationId: VAULT_APP_ID })
  }

  /** The vault's app account as an `Account` value for test transactions. */
  function vaultAccount() {
    return ctx.ledger.getAccount(Bytes(algosdk.decodeAddress(algosdk.getApplicationAddress(VAULT_APP_ID).toString()).publicKey))
  }

  function createCampaign(goal = GOAL, deadline = DEADLINE, startsAt = 0, hardCap = 0) {
    const contract = ctx.contract.create(Campaign)
    contract.create(vaultApp(), TITLE, METADATA_URI, goal, deadline, startsAt, hardCap)
    return contract
  }

  /**
   * A campaign bound to a real ClaimsVault with a Registry binding, for the delete group-shape check.
   *
   * @param registryAppId The Registry app id the vault points at.
   * @returns The campaign, its Registry app, and the campaign app id.
   */
  function createCampaignWithRegistry(registryAppId = REGISTRY_APP_ID) {
    const vault = ctx.contract.create(ClaimsVault)
    // eslint-disable-next-line no-restricted-syntax, @typescript-eslint/no-unsafe-type-assertion -- the offline ledger stores an Application-typed global; the AVM stores uint64.
    ;(vault.registry as unknown as { value: unknown }).value = registryAppId
    const contract = ctx.contract.create(Campaign)
    contract.create(ctx.ledger.getApplicationForContract(vault), TITLE, METADATA_URI, GOAL, DEADLINE, 0, 0)
    return {
      contract,
      registryApp: ctx.any.application({ applicationId: registryAppId }),
      campaignId: toExternalValue(ctx.ledger.getApplicationForContract(contract).id),
    }
  }

  function rootHex(contract: Campaign): string {
    return Buffer.from(toExternalValue(contract.root.value)).toString('hex')
  }

  /**
   * Big-endian uint64 bytes for ABI app args.
   *
   * @param value The value.
   * @returns Eight bytes.
   */
  function toU64(value: number | bigint): Uint8Array {
    const buf = Buffer.alloc(8)
    buf.writeBigUInt64BE(BigInt(value))
    return new Uint8Array(buf)
  }

  /** Hex of the first inner app call's method selector (keeps the embedded vault selectors in sync). */
  function firstInnerSelector(): string {
    const call = ctx.txn.lastGroup.getItxnGroup(0).getApplicationCallInnerTxn()
    return Buffer.from(toExternalValue(call.appArgs(0))).toString('hex')
  }

  /**
   * Pledge `amount` as `backer`, asserting root/n/raised against the oracle at every step.
   *
   * @param contract The campaign to pledge to.
   * @param backer The non-creator backer.
   * @param amount Pledge amount in microAlgos.
   * @returns The pledge payment's TxID (hex), for later spend proofs.
   */
  function pledgeAs(contract: Campaign, backer: Account, amount: number): string {
    const front = oracle.frontier()
    const frontier = Buffer.concat(front.peaks.map((p) => Buffer.from(p, 'hex')))
    const campaignId = toExternalValue(ctx.ledger.getApplicationForContract(contract).id)
    let txid = ''
    ctx.txn
      .createScope(
        [
          ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(), amount }),
          ctx.any.txn.applicationCall({ appId: contract, sender: backer }),
          ctx.any.txn.applicationCall({
            appId: contract.vault.value,
            sender: backer,
            appArgs: [VAULT_CREDIT_SELECTOR, toU64(campaignId), toU64(amount)],
          }),
        ],
        1,
      )
      .execute(() => {
        // Rebuild the payment handle inside the scope so the mock carries the scope's transaction.
        const pay = ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(), amount })
        txid = Buffer.from(toExternalValue(pay.txnId)).toString('hex')
        contract.pledge(pay, Bytes(frontier))
      })
    const expected = oracle.append(accountHex(backer), BigInt(amount), txid)
    expect(contract.n.value).toStrictEqual(expected.n)
    expect(rootHex(contract)).toStrictEqual(expected.root)
    expect(contract.raised.value).toStrictEqual(expected.raised)
    return txid
  }

  describe('create', () => {
    test('sets global state with an empty tree', () => {
      const contract = createCampaign()

      expect(contract.creator.value).toStrictEqual(ctx.defaultSender)
      expect(contract.vault.value.id).toStrictEqual(VAULT_APP_ID)
      expect(contract.title.value).toStrictEqual(TITLE)
      expect(contract.metadataUri.value).toStrictEqual(METADATA_URI)
      expect(contract.goal.value).toStrictEqual(GOAL)
      expect(contract.deadline.value).toStrictEqual(DEADLINE)
      expect(contract.startsAt.value).toStrictEqual(0)
      expect(contract.hardCap.value).toStrictEqual(0)
      expect(contract.raised.value).toStrictEqual(0)
      expect(contract.status.value).toStrictEqual(STATUS_OPEN)
      expect(rootHex(contract)).toStrictEqual(ZERO_ROOT_HEX)
      expect(contract.n.value).toStrictEqual(0)
    })

    test('rejects a zero vault', () => {
      const contract = ctx.contract.create(Campaign)
      expect(() => {
        contract.create(ctx.any.application({ applicationId: 0 }), TITLE, METADATA_URI, GOAL, DEADLINE, 0, 0)
      }).toThrow('vault required')
    })

    test('rejects an empty title', () => {
      const contract = ctx.contract.create(Campaign)
      expect(() => {
        contract.create(vaultApp(), Bytes(''), METADATA_URI, GOAL, DEADLINE, 0, 0)
      }).toThrow('title must not be empty')
    })

    test('accepts a title at the 123-byte cap', () => {
      const contract = ctx.contract.create(Campaign)
      contract.create(vaultApp(), Bytes(Buffer.alloc(123)), METADATA_URI, GOAL, DEADLINE, 0, 0)
      expect(contract.title.value.length).toStrictEqual(123)
    })

    test('rejects a title over 123 bytes', () => {
      const contract = ctx.contract.create(Campaign)
      expect(() => {
        contract.create(vaultApp(), Bytes(Buffer.alloc(124)), METADATA_URI, GOAL, DEADLINE, 0, 0)
      }).toThrow('title must be 123 bytes or fewer')
    })

    test('accepts a metadata uri at the 117-byte cap', () => {
      const contract = ctx.contract.create(Campaign)
      contract.create(vaultApp(), TITLE, Bytes(Buffer.alloc(117)), GOAL, DEADLINE, 0, 0)
      expect(contract.metadataUri.value.length).toStrictEqual(117)
    })

    test('rejects a metadata uri over 117 bytes', () => {
      const contract = ctx.contract.create(Campaign)
      expect(() => {
        contract.create(vaultApp(), TITLE, Bytes(Buffer.alloc(118)), GOAL, DEADLINE, 0, 0)
      }).toThrow('metadata uri must be 117 bytes or fewer')
    })

    test('rejects a goal below the minimum pledge', () => {
      const contract = ctx.contract.create(Campaign)
      expect(() => {
        contract.create(vaultApp(), TITLE, METADATA_URI, Number(MIN_GOAL_MICRO_ALGOS) - 1, DEADLINE, 0, 0)
      }).toThrow('goal below minimum')
    })

    test('accepts a goal exactly at the minimum pledge', () => {
      const contract = ctx.contract.create(Campaign)
      contract.create(vaultApp(), TITLE, METADATA_URI, Number(MIN_GOAL_MICRO_ALGOS), DEADLINE, 0, 0)
      expect(BigInt(contract.goal.value)).toStrictEqual(MIN_GOAL_MICRO_ALGOS)
    })

    test('accepts a goal at the total ALGO supply', () => {
      const contract = ctx.contract.create(Campaign)
      contract.create(vaultApp(), TITLE, METADATA_URI, Uint64(MAX_GOAL_MICRO_ALGOS), DEADLINE, 0, 0)
      expect(BigInt(contract.goal.value)).toStrictEqual(MAX_GOAL_MICRO_ALGOS)
    })

    test('rejects a goal above the total ALGO supply', () => {
      const contract = ctx.contract.create(Campaign)
      expect(() => {
        contract.create(vaultApp(), TITLE, METADATA_URI, Uint64(MAX_GOAL_MICRO_ALGOS + 1n), DEADLINE, 0, 0)
      }).toThrow('goal too large')
    })

    test('rejects a deadline in the past', () => {
      const contract = ctx.contract.create(Campaign)
      expect(() => {
        contract.create(vaultApp(), TITLE, METADATA_URI, GOAL, CREATION_TIME, 0, 0)
      }).toThrow('deadline must be at least one day out')
    })

    test('rejects a deadline below the one-day minimum', () => {
      const contract = ctx.contract.create(Campaign)
      expect(() => {
        contract.create(vaultApp(), TITLE, METADATA_URI, GOAL, CREATION_TIME + MIN_CAMPAIGN_DURATION_SECONDS - 1, 0, 0)
      }).toThrow('deadline must be at least one day out')
    })

    test('accepts a deadline exactly at the one-day minimum', () => {
      const contract = ctx.contract.create(Campaign)
      contract.create(vaultApp(), TITLE, METADATA_URI, GOAL, CREATION_TIME + MIN_CAMPAIGN_DURATION_SECONDS, 0, 0)
      expect(contract.deadline.value).toStrictEqual(CREATION_TIME + MIN_CAMPAIGN_DURATION_SECONDS)
    })

    test('accepts a deadline exactly at the maximum duration', () => {
      const contract = ctx.contract.create(Campaign)
      contract.create(vaultApp(), TITLE, METADATA_URI, GOAL, CREATION_TIME + MAX_CAMPAIGN_DURATION_SECONDS, 0, 0)
      expect(contract.deadline.value).toStrictEqual(CREATION_TIME + MAX_CAMPAIGN_DURATION_SECONDS)
    })

    test('rejects a deadline beyond the maximum duration', () => {
      const contract = ctx.contract.create(Campaign)
      expect(() => {
        contract.create(vaultApp(), TITLE, METADATA_URI, GOAL, CREATION_TIME + MAX_CAMPAIGN_DURATION_SECONDS + 1, 0, 0)
      }).toThrow('deadline too far')
    })

    test('rejects a scheduled start time not in the future', () => {
      const contract = ctx.contract.create(Campaign)
      expect(() => {
        contract.create(vaultApp(), TITLE, METADATA_URI, GOAL, DEADLINE, CREATION_TIME, 0)
      }).toThrow('start time must be in the future')
    })

    test('rejects a scheduled start time beyond the 90-day lead cap', () => {
      const contract = ctx.contract.create(Campaign)
      const startsAt = CREATION_TIME + MAX_CAMPAIGN_LEAD_SECONDS + 1
      expect(() => {
        contract.create(vaultApp(), TITLE, METADATA_URI, GOAL, startsAt + MIN_CAMPAIGN_DURATION_SECONDS, startsAt, 0)
      }).toThrow('start time too far')
    })

    test('measures duration from startsAt and accepts maximum lead plus maximum duration', () => {
      const contract = ctx.contract.create(Campaign)
      const startsAt = CREATION_TIME + MAX_CAMPAIGN_LEAD_SECONDS
      const deadline = startsAt + MAX_CAMPAIGN_DURATION_SECONDS
      contract.create(vaultApp(), TITLE, METADATA_URI, GOAL, deadline, startsAt, 0)
      expect(contract.startsAt.value).toStrictEqual(startsAt)
      expect(contract.deadline.value).toStrictEqual(deadline)
    })

    test('rejects a scheduled deadline below one day after startsAt', () => {
      const contract = ctx.contract.create(Campaign)
      const startsAt = CREATION_TIME + 3_600
      expect(() => {
        contract.create(vaultApp(), TITLE, METADATA_URI, GOAL, startsAt + MIN_CAMPAIGN_DURATION_SECONDS - 1, startsAt, 0)
      }).toThrow('deadline must be at least one day out')
    })

    test('rejects a hard cap below the goal', () => {
      const contract = ctx.contract.create(Campaign)
      expect(() => {
        contract.create(vaultApp(), TITLE, METADATA_URI, GOAL, DEADLINE, 0, GOAL - 1)
      }).toThrow('hard cap below goal')
    })

    test('accepts a hard cap equal to the goal and at the total ALGO supply', () => {
      const vault = vaultApp()
      const atGoal = ctx.contract.create(Campaign)
      atGoal.create(vault, TITLE, METADATA_URI, GOAL, DEADLINE, 0, GOAL)
      expect(atGoal.hardCap.value).toStrictEqual(GOAL)

      const atMax = ctx.contract.create(Campaign)
      atMax.create(vault, TITLE, METADATA_URI, GOAL, DEADLINE, 0, Uint64(MAX_GOAL_MICRO_ALGOS))
      expect(BigInt(atMax.hardCap.value)).toStrictEqual(MAX_GOAL_MICRO_ALGOS)
    })

    test('rejects a hard cap above the total ALGO supply', () => {
      const contract = ctx.contract.create(Campaign)
      expect(() => {
        contract.create(vaultApp(), TITLE, METADATA_URI, GOAL, DEADLINE, 0, Uint64(MAX_GOAL_MICRO_ALGOS + 1n))
      }).toThrow('hard cap too large')
    })
  })

  describe('pledge', () => {
    test('enforces hardCap strictly and allows pledges again after a cancel frees room', () => {
      const cap = GOAL + 2_000_000
      const contract = createCampaign(GOAL, CREATION_TIME + 2 * MIN_CAMPAIGN_DURATION_SECONDS, 0, cap)
      const backerA = ctx.any.account()
      const backerB = ctx.any.account()

      const txA = pledgeAs(contract, backerA, GOAL)
      pledgeAs(contract, backerB, 2_000_000)
      expect(contract.raised.value).toStrictEqual(cap)

      expect(() => {
        pledgeAs(contract, backerB, Number(MIN_PLEDGE_MICRO_ALGOS))
      }).toThrow('pledge exceeds hard cap')

      // Standard deadline lifecycle: cancel frees room under cap, and claim still requires deadline.
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: contract, sender: ctx.defaultSender })]).execute(() => {
        expect(() => {
          contract.claim()
        }).toThrow('deadline has not passed')
      })
      spendAs(contract, backerA, 0, GOAL, txA, 'cancelPledge')
      pledgeAs(contract, backerB, GOAL)
      expect(contract.raised.value).toStrictEqual(cap)
    })
    test('rejects a pledge before a scheduled startsAt and accepts at startsAt', () => {
      const startsAt = CREATION_TIME + 3_600
      const contract = createCampaign(GOAL, startsAt + MIN_CAMPAIGN_DURATION_SECONDS, startsAt)
      const backer = ctx.any.account()
      const amount = 1_000_000
      const pay = ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(), amount })
      const credit = ctx.any.txn.applicationCall({
        appId: contract.vault.value,
        sender: backer,
        appArgs: [VAULT_CREDIT_SELECTOR, toU64(ctx.ledger.getApplicationForContract(contract).id), toU64(amount)],
      })
      ctx.txn.createScope([pay, ctx.any.txn.applicationCall({ appId: contract, sender: backer }), credit], 1).execute(() => {
        expect(() => {
          contract.pledge(pay, Bytes(new Uint8Array()))
        }).toThrow('campaign has not started yet')
      })

      ctx.ledger.patchGlobalData({ latestTimestamp: startsAt })
      pledgeAs(contract, backer, amount)
      expect(contract.raised.value).toStrictEqual(amount)
    })

    test('appends four pledges, root/n/raised matching the oracle at every step', () => {
      const contract = createCampaign()
      const backers = [ctx.any.account(), ctx.any.account(), ctx.any.account()]

      const backerA = backers[0] ?? ctx.defaultSender
      const backerB = backers[1] ?? ctx.defaultSender
      const backerC = backers[2] ?? ctx.defaultSender
      pledgeAs(contract, backerA, 3_000_000)
      pledgeAs(contract, backerB, 1_000_000)
      pledgeAs(contract, backerA, 2_000_000)
      pledgeAs(contract, backerC, 1_000_000)

      expect(contract.n.value).toStrictEqual(4)
      expect(contract.raised.value).toStrictEqual(7_000_000)
    })

    test('rejects a pledge at the supported tree size cap', () => {
      const contract = createCampaign()
      const backer = ctx.any.account()
      const campaignId = toExternalValue(ctx.ledger.getApplicationForContract(contract).id)
      ctx.ledger.setGlobalState(contract, Bytes('n'), MAX_TREE_SIZE)
      const pay = ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(), amount: Uint64(MIN_PLEDGE_MICRO_ALGOS) })
      const group = [
        pay,
        ctx.any.txn.applicationCall({ appId: contract, sender: backer }),
        ctx.any.txn.applicationCall({
          appId: contract.vault.value,
          sender: backer,
          appArgs: [VAULT_CREDIT_SELECTOR, toU64(campaignId), toU64(Number(MIN_PLEDGE_MICRO_ALGOS))],
        }),
      ]
      ctx.txn.createScope(group, 1).execute(() => {
        expect(() => {
          contract.pledge(pay, Bytes(new Uint8Array()))
        }).toThrow('campaign reached maximum size')
      })
      expect(contract.n.value).toStrictEqual(MAX_TREE_SIZE)
    })

    test('accepts the last pledge at N=524,286', () => {
      const contract = createCampaign()
      const backer = ctx.any.account()
      const campaignId = toExternalValue(ctx.ledger.getApplicationForContract(contract).id)
      const before = oracle.bulk(MAX_TREE_SIZE - 1n)
      ctx.ledger.setGlobalState(contract, Bytes('n'), 524_286)
      ctx.ledger.setGlobalState(contract, Bytes('root'), Bytes(Buffer.from(before.root, 'hex')))
      const frontier = Buffer.concat(before.peaks.map((p) => Buffer.from(p, 'hex')))
      const pay = ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(), amount: Uint64(MIN_PLEDGE_MICRO_ALGOS) })
      const group = [
        pay,
        ctx.any.txn.applicationCall({ appId: contract, sender: backer }),
        ctx.any.txn.applicationCall({
          appId: contract.vault.value,
          sender: backer,
          appArgs: [VAULT_CREDIT_SELECTOR, toU64(campaignId), toU64(Number(MIN_PLEDGE_MICRO_ALGOS))],
        }),
      ]
      ctx.txn.createScope(group, 1).execute(() => {
        const scopedPay = ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(), amount: Uint64(MIN_PLEDGE_MICRO_ALGOS) })
        const txid = Buffer.from(toExternalValue(scopedPay.txnId)).toString('hex')
        const after = oracle.bulk(MAX_TREE_SIZE, {
          k: Number(MAX_TREE_SIZE - 1n),
          backer: accountHex(backer),
          amount: MIN_PLEDGE_MICRO_ALGOS,
          txid,
        })
        contract.pledge(scopedPay, Bytes(frontier))
        expect(contract.n.value).toStrictEqual(MAX_TREE_SIZE)
        expect(rootHex(contract)).toStrictEqual(after.root)
        expect(contract.raised.value).toStrictEqual(MIN_PLEDGE_MICRO_ALGOS)
      })
    })

    test('rejects a second pledge without its own trailing credit', () => {
      const contract = createCampaign()
      const backer = ctx.any.account()
      const campaignId = toExternalValue(ctx.ledger.getApplicationForContract(contract).id)
      const pay = ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(), amount: Uint64(MIN_PLEDGE_MICRO_ALGOS) })
      const group = [
        pay,
        ctx.any.txn.applicationCall({ appId: contract, sender: backer }),
        ctx.any.txn.applicationCall({
          appId: contract.vault.value,
          sender: backer,
          appArgs: [VAULT_CREDIT_SELECTOR, toU64(campaignId), toU64(Number(MIN_PLEDGE_MICRO_ALGOS))],
        }),
      ]
      ctx.txn.createScope(group, 1).execute(() => {
        contract.pledge(pay, Bytes(new Uint8Array()))
      })
      const frontier = contract.root.value
      const secondPay = ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(), amount: Uint64(MIN_PLEDGE_MICRO_ALGOS) })
      const secondGroup = [secondPay, ctx.any.txn.applicationCall({ appId: contract, sender: backer })]
      ctx.txn.createScope(secondGroup, 1).execute(() => {
        expect(() => {
          contract.pledge(secondPay, frontier)
        }).toThrow('credit must follow pledge')
      })

      expect(contract.n.value).toStrictEqual(1)
      expect(contract.raised.value).toStrictEqual(MIN_PLEDGE_MICRO_ALGOS)
    })

    test('rejects a pledge without a matching vault credit', () => {
      const contract = createCampaign()
      const backer = ctx.any.account()
      const campaignId = toExternalValue(ctx.ledger.getApplicationForContract(contract).id)
      const pay = ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(), amount: Uint64(MIN_PLEDGE_MICRO_ALGOS) })
      const pledgeCall = ctx.any.txn.applicationCall({ appId: contract, sender: backer })
      const other = ctx.any.account()
      const otherApp = ctx.any.application({ applicationId: 999 })
      const credit = (overrides: { appId?: Application; sender?: Account; appArgs?: unknown[]; onCompletion?: OnCompleteAction } = {}) =>
        ctx.any.txn.applicationCall({
          appId: overrides.appId ?? contract.vault.value,
          sender: overrides.sender ?? backer,
          appArgs: overrides.appArgs ?? [VAULT_CREDIT_SELECTOR, toU64(campaignId), toU64(Number(MIN_PLEDGE_MICRO_ALGOS))],
          onCompletion: overrides.onCompletion ?? OnCompleteAction.NoOp,
        })

      const cases: { group: Parameters<typeof ctx.txn.createScope>[0]; expected: string }[] = [
        { group: [pay, pledgeCall], expected: 'credit must follow pledge' },
        {
          group: [
            pay,
            pledgeCall,
            ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(), amount: Uint64(MIN_PLEDGE_MICRO_ALGOS) }),
          ],
          // The offline emulator reports the typed gtxn cast rejection directly; compiled TEAL asserts transaction type is appl.
          expected: 'Invalid transaction type: 1',
        },
        { group: [pay, pledgeCall, credit({ appId: otherApp })], expected: 'credit must call the vault' },
        { group: [pay, pledgeCall, credit({ sender: other })], expected: 'credit must come from the pledger' },
        { group: [pay, pledgeCall, credit({ onCompletion: OnCompleteAction.ClearState })], expected: 'credit must be a NoOp call' },
        {
          group: [pay, pledgeCall, credit({ appArgs: [VAULT_CREDIT_SELECTOR, toU64(campaignId)] })],
          expected: 'credit args mismatch',
        },
        {
          group: [
            pay,
            pledgeCall,
            credit({ appArgs: [Bytes.fromHex('00000000'), toU64(campaignId), toU64(Number(MIN_PLEDGE_MICRO_ALGOS))] }),
          ],
          expected: 'credit selector mismatch',
        },
        {
          group: [
            pay,
            pledgeCall,
            credit({ appArgs: [VAULT_CREDIT_SELECTOR, toU64(campaignId + 1n), toU64(Number(MIN_PLEDGE_MICRO_ALGOS))] }),
          ],
          expected: 'credit app mismatch',
        },
        {
          group: [
            pay,
            pledgeCall,
            credit({ appArgs: [VAULT_CREDIT_SELECTOR, toU64(campaignId), toU64(Number(MIN_PLEDGE_MICRO_ALGOS) + 1)] }),
          ],
          expected: 'credit amount mismatch',
        },
      ]

      for (const { group, expected } of cases) {
        ctx.txn.createScope(group, 1).execute(() => {
          expect(() => {
            contract.pledge(pay, Bytes(new Uint8Array()))
          }).toThrow(expected)
        })
      }
      expect(contract.n.value).toStrictEqual(0)
      expect(contract.raised.value).toStrictEqual(0)
    })

    test('rejects pledging after the deadline', () => {
      const contract = createCampaign()
      ctx.ledger.patchGlobalData({ latestTimestamp: DEADLINE })
      const backer = ctx.any.account()
      ctx.txn
        .createScope([
          ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(), amount: 100 }),
          ctx.any.txn.applicationCall({ appId: contract, sender: backer }),
        ])
        .execute(() => {
          expect(() => {
            contract.pledge(ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(), amount: 100 }), Bytes(new Uint8Array()))
          }).toThrow('pledging is closed')
        })
    })

    test('rejects a failed campaign', () => {
      const contract = createCampaign()
      contract.status.value = STATUS_FAILED
      const backer = ctx.any.account()
      ctx.txn
        .createScope([
          ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(), amount: 100 }),
          ctx.any.txn.applicationCall({ appId: contract, sender: backer }),
        ])
        .execute(() => {
          expect(() => {
            contract.pledge(ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(), amount: 100 }), Bytes(new Uint8Array()))
          }).toThrow('campaign is not open')
        })
    })

    test('rejects a payment to the wrong receiver', () => {
      const contract = createCampaign()
      const backer = ctx.any.account()
      const other = ctx.any.account()
      ctx.txn
        .createScope([
          ctx.any.txn.payment({ sender: backer, receiver: other, amount: 100 }),
          ctx.any.txn.applicationCall({ appId: contract, sender: backer }),
        ])
        .execute(() => {
          expect(() => {
            contract.pledge(ctx.any.txn.payment({ sender: backer, receiver: other, amount: 100 }), Bytes(new Uint8Array()))
          }).toThrow('payment must be made to the vault')
        })
    })

    test('rejects a payment from someone other than the caller', () => {
      const contract = createCampaign()
      const backer = ctx.any.account()
      const other = ctx.any.account()
      ctx.txn
        .createScope([
          ctx.any.txn.payment({ sender: other, receiver: vaultAccount(), amount: 100 }),
          ctx.any.txn.applicationCall({ appId: contract, sender: backer }),
        ])
        .execute(() => {
          expect(() => {
            contract.pledge(ctx.any.txn.payment({ sender: other, receiver: vaultAccount(), amount: 100 }), Bytes(new Uint8Array()))
          }).toThrow('payment must come from the caller')
        })
    })

    test('rejects a payment that closes the sender account', () => {
      const contract = createCampaign()
      const backer = ctx.any.account()
      ctx.txn
        .createScope([
          ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(), amount: 100, closeRemainderTo: vaultAccount() }),
          ctx.any.txn.applicationCall({ appId: contract, sender: backer }),
        ])
        .execute(() => {
          expect(() => {
            contract.pledge(
              ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(), amount: 100, closeRemainderTo: vaultAccount() }),
              Bytes(new Uint8Array()),
            )
          }).toThrow('payment must not close')
        })
    })

    test('rejects a payment that rekeys the sender', () => {
      const contract = createCampaign()
      const backer = ctx.any.account()
      ctx.txn
        .createScope([
          ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(), amount: 100, rekeyTo: ctx.any.account() }),
          ctx.any.txn.applicationCall({ appId: contract, sender: backer }),
        ])
        .execute(() => {
          expect(() => {
            contract.pledge(
              ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(), amount: 100, rekeyTo: ctx.any.account() }),
              Bytes(new Uint8Array()),
            )
          }).toThrow('payment must not rekey')
        })
    })

    test('rejects a zero pledge', () => {
      const contract = createCampaign()
      const backer = ctx.any.account()
      ctx.txn
        .createScope([
          ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(), amount: 0 }),
          ctx.any.txn.applicationCall({ appId: contract, sender: backer }),
        ])
        .execute(() => {
          expect(() => {
            contract.pledge(ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(), amount: 0 }), Bytes(new Uint8Array()))
          }).toThrow('pledge below minimum')
        })
    })

    test('rejects a pledge one µA below the minimum', () => {
      const contract = createCampaign()
      const backer = ctx.any.account()
      const campaignId = toExternalValue(ctx.ledger.getApplicationForContract(contract).id)
      const amount = Number(MIN_PLEDGE_MICRO_ALGOS) - 1
      const pay = ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(), amount })
      const group = [
        pay,
        ctx.any.txn.applicationCall({ appId: contract, sender: backer }),
        ctx.any.txn.applicationCall({
          appId: contract.vault.value,
          sender: backer,
          appArgs: [VAULT_CREDIT_SELECTOR, toU64(campaignId), toU64(amount)],
        }),
      ]
      ctx.txn.createScope(group, 1).execute(() => {
        expect(() => {
          contract.pledge(pay, Bytes(new Uint8Array()))
        }).toThrow('pledge below minimum')
      })
    })

    test('accepts a pledge exactly at the minimum', () => {
      const contract = createCampaign()
      const backer = ctx.any.account()
      pledgeAs(contract, backer, Number(MIN_PLEDGE_MICRO_ALGOS))
      expect(contract.n.value).toStrictEqual(1)
      expect(contract.raised.value).toStrictEqual(MIN_PLEDGE_MICRO_ALGOS)
    })

    test('accepts a pledge exactly at the total ALGO supply', () => {
      const contract = createCampaign()
      const backer = ctx.any.account()
      const campaignId = toExternalValue(ctx.ledger.getApplicationForContract(contract).id)
      const amount = Uint64(MAX_PLEDGE_MICRO_ALGOS)
      const pay = ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(), amount })
      const group = [
        pay,
        ctx.any.txn.applicationCall({ appId: contract, sender: backer }),
        ctx.any.txn.applicationCall({
          appId: contract.vault.value,
          sender: backer,
          appArgs: [VAULT_CREDIT_SELECTOR, toU64(campaignId), toU64(MAX_PLEDGE_MICRO_ALGOS)],
        }),
      ]
      ctx.txn.createScope(group, 1).execute(() => {
        contract.pledge(ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(), amount }), Bytes(new Uint8Array()))
      })
      expect(BigInt(contract.raised.value)).toStrictEqual(MAX_PLEDGE_MICRO_ALGOS)
    })

    test('rejects a pledge above the total ALGO supply', () => {
      const contract = createCampaign()
      const backer = ctx.any.account()
      const campaignId = toExternalValue(ctx.ledger.getApplicationForContract(contract).id)
      const amount = Uint64(MAX_PLEDGE_MICRO_ALGOS + 1n)
      const pay = ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(), amount })
      const group = [
        pay,
        ctx.any.txn.applicationCall({ appId: contract, sender: backer }),
        ctx.any.txn.applicationCall({
          appId: contract.vault.value,
          sender: backer,
          appArgs: [VAULT_CREDIT_SELECTOR, toU64(campaignId), toU64(amount)],
        }),
      ]
      ctx.txn.createScope(group, 1).execute(() => {
        expect(() => {
          contract.pledge(pay, Bytes(new Uint8Array()))
        }).toThrow('pledge too large')
      })
    })

    test('rejects a pledge that would overflow raised', () => {
      const contract = createCampaign()
      const backer = ctx.any.account()
      const campaignId = toExternalValue(ctx.ledger.getApplicationForContract(contract).id)
      contract.raised.value = Uint64(MAX_UINT64 - MIN_PLEDGE_MICRO_ALGOS + 1n)
      const pay = ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(), amount: Uint64(MIN_PLEDGE_MICRO_ALGOS) })
      const group = [
        pay,
        ctx.any.txn.applicationCall({ appId: contract, sender: backer }),
        ctx.any.txn.applicationCall({
          appId: contract.vault.value,
          sender: backer,
          appArgs: [VAULT_CREDIT_SELECTOR, toU64(campaignId), toU64(Number(MIN_PLEDGE_MICRO_ALGOS))],
        }),
      ]
      ctx.txn.createScope(group, 1).execute(() => {
        expect(() => {
          contract.pledge(pay, Bytes(new Uint8Array()))
        }).toThrow('raised overflow')
      })
      expect(BigInt(contract.raised.value)).toStrictEqual(MAX_UINT64 - MIN_PLEDGE_MICRO_ALGOS + 1n)
    })

    test('rejects a creator self-pledge', () => {
      const contract = createCampaign()
      ctx.txn
        .createScope([
          ctx.any.txn.payment({ sender: ctx.defaultSender, receiver: vaultAccount(), amount: 100 }),
          ctx.any.txn.applicationCall({ appId: contract, sender: ctx.defaultSender }),
        ])
        .execute(() => {
          expect(() => {
            contract.pledge(
              ctx.any.txn.payment({ sender: ctx.defaultSender, receiver: vaultAccount(), amount: 100 }),
              Bytes(new Uint8Array()),
            )
          }).toThrow('creator cannot pledge to their own campaign')
        })
    })

    test('rejects a frontier of the wrong length', () => {
      const contract = createCampaign()
      const backer = ctx.any.account()
      pledgeAs(contract, backer, Number(MIN_PLEDGE_MICRO_ALGOS))
      ctx.txn
        .createScope([
          ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(), amount: Uint64(MIN_PLEDGE_MICRO_ALGOS) }),
          ctx.any.txn.applicationCall({ appId: contract, sender: backer }),
        ])
        .execute(() => {
          expect(() => {
            contract.pledge(
              ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(), amount: Uint64(MIN_PLEDGE_MICRO_ALGOS) }),
              Bytes(new Uint8Array()),
            )
          }).toThrow('bad frontier length')
        })
    })

    test('rejects a forged frontier', () => {
      const contract = createCampaign()
      const backer = ctx.any.account()
      pledgeAs(contract, backer, Number(MIN_PLEDGE_MICRO_ALGOS))
      const front = oracle.frontier()
      const forged = Buffer.concat(front.peaks.map((p) => Buffer.from(p, 'hex')))
      forged[0] = forged[0] === 0 ? 1 : 0
      ctx.txn
        .createScope([
          ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(), amount: Uint64(MIN_PLEDGE_MICRO_ALGOS) }),
          ctx.any.txn.applicationCall({ appId: contract, sender: backer }),
        ])
        .execute(() => {
          expect(() => {
            contract.pledge(
              ctx.any.txn.payment({ sender: backer, receiver: vaultAccount(), amount: Uint64(MIN_PLEDGE_MICRO_ALGOS) }),
              Bytes(forged),
            )
          }).toThrow('stale or forged frontier')
        })
      // State untouched by the failed append.
      const state = oracle.state()
      expect(contract.n.value).toStrictEqual(state.n)
      expect(rootHex(contract)).toStrictEqual(state.root)
    })

    test('rejects a stale frontier after another pledge lands', () => {
      const contract = createCampaign()
      const backerA = ctx.any.account()
      const backerB = ctx.any.account()
      pledgeAs(contract, backerA, Number(MIN_PLEDGE_MICRO_ALGOS))
      const front = oracle.frontier()
      const stale = Buffer.concat(front.peaks.map((p) => Buffer.from(p, 'hex')))
      pledgeAs(contract, backerB, Number(MIN_PLEDGE_MICRO_ALGOS))
      ctx.txn
        .createScope([
          ctx.any.txn.payment({ sender: backerA, receiver: vaultAccount(), amount: Uint64(MIN_PLEDGE_MICRO_ALGOS) }),
          ctx.any.txn.applicationCall({ appId: contract, sender: backerA }),
        ])
        .execute(() => {
          expect(() => {
            contract.pledge(
              ctx.any.txn.payment({ sender: backerA, receiver: vaultAccount(), amount: Uint64(MIN_PLEDGE_MICRO_ALGOS) }),
              Bytes(stale),
            )
          }).toThrow('stale or forged frontier')
        })
    })
  })

  describe('cancelPledge', () => {
    test('rejects cancellation after the deadline', () => {
      const contract = createCampaign()
      ctx.ledger.patchGlobalData({ latestTimestamp: DEADLINE })
      expect(() => {
        contract.cancelPledge(0, 100, Bytes(Buffer.alloc(32), { length: 32 }), Bytes(new Uint8Array()))
      }).toThrow('pledging is closed')
    })

    test('rejects cancellation on a non-open campaign', () => {
      const contract = createCampaign()
      contract.status.value = STATUS_FAILED
      expect(() => {
        contract.cancelPledge(0, 100, Bytes(Buffer.alloc(32), { length: 32 }), Bytes(new Uint8Array()))
      }).toThrow('campaign is not open')
    })

    test('cancels a pledge differentially and rejects its double-spend', () => {
      const contract = createCampaign()
      const backerA = ctx.any.account()
      const backerB = ctx.any.account()
      const txidA = pledgeAs(contract, backerA, 1_000_000)
      pledgeAs(contract, backerB, 2_000_000)

      spendAs(contract, backerA, 0, 1_000_000, txidA, 'cancelPledge')
      expect(contract.raised.value).toStrictEqual(2_000_000)
      expect(firstInnerSelector()).toStrictEqual('b0e0eedf')

      // The same proof no longer verifies: the leaf holds Z now.
      const blob = oracle.pathBlob(0)
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: contract, sender: backerA })]).execute(() => {
        expect(() => {
          contract.cancelPledge(0, 1_000_000, Bytes(Buffer.from(txidA, 'hex'), { length: 32 }), Bytes(blob))
        }).toThrow('proof does not match root')
      })
      expect(contract.raised.value).toStrictEqual(2_000_000)
    })

    test('rejects a final-day cancel that would drop a successful campaign below its goal', () => {
      const contract = createCampaign(2_000_000, DEADLINE)
      const backerA = ctx.any.account()
      const backerB = ctx.any.account()
      const txidA = pledgeAs(contract, backerA, 1_000_000)
      pledgeAs(contract, backerB, 1_000_000)
      ctx.ledger.patchGlobalData({ latestTimestamp: DEADLINE - 1 })

      const blob = oracle.pathBlob(0)
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: contract, sender: backerA })]).execute(() => {
        expect(() => {
          contract.cancelPledge(0, 1_000_000, Bytes(Buffer.from(txidA, 'hex'), { length: 32 }), Bytes(blob))
        }).toThrow('cancel would drop below goal in the final day')
      })
      expect(contract.raised.value).toStrictEqual(2_000_000)
    })

    test('protects a one-day campaign from launch once its goal is reached', () => {
      const contract = createCampaign(1_000_000, DEADLINE)
      const backer = ctx.any.account()
      const txid = pledgeAs(contract, backer, 1_000_000)
      ctx.ledger.patchGlobalData({ latestTimestamp: CREATION_TIME })

      const blob = oracle.pathBlob(0)
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: contract, sender: backer })]).execute(() => {
        expect(() => {
          contract.cancelPledge(0, 1_000_000, Bytes(Buffer.from(txid, 'hex'), { length: 32 }), Bytes(blob))
        }).toThrow('cancel would drop below goal in the final day')
      })
      expect(contract.raised.value).toStrictEqual(1_000_000)
    })

    test('allows a final-day cancel that keeps the campaign at or above its goal', () => {
      const contract = createCampaign(1_000_000, DEADLINE)
      const backerA = ctx.any.account()
      const backerB = ctx.any.account()
      const txidA = pledgeAs(contract, backerA, 1_000_000)
      pledgeAs(contract, backerB, 1_000_000)
      ctx.ledger.patchGlobalData({ latestTimestamp: DEADLINE - 1 })

      spendAs(contract, backerA, 0, 1_000_000, txidA, 'cancelPledge')
      expect(contract.raised.value).toStrictEqual(1_000_000)
    })

    test('allows a final-day cancel when the campaign is already below its goal', () => {
      const contract = createCampaign(2_000_000, DEADLINE)
      const backer = ctx.any.account()
      const txid = pledgeAs(contract, backer, 1_000_000)
      ctx.ledger.patchGlobalData({ latestTimestamp: DEADLINE - 1 })

      spendAs(contract, backer, 0, 1_000_000, txid, 'cancelPledge')
      expect(contract.raised.value).toStrictEqual(0)
    })

    test('allows a goal-dropping cancel before the final day', () => {
      const contract = createCampaign(2_000_000, CREATION_TIME + 2 * MIN_CAMPAIGN_DURATION_SECONDS)
      const backerA = ctx.any.account()
      const backerB = ctx.any.account()
      const txidA = pledgeAs(contract, backerA, 1_000_000)
      pledgeAs(contract, backerB, 1_000_000)
      ctx.ledger.patchGlobalData({ latestTimestamp: CREATION_TIME + MIN_CAMPAIGN_DURATION_SECONDS - 1 })

      spendAs(contract, backerA, 0, 1_000_000, txidA, 'cancelPledge')
      expect(contract.raised.value).toStrictEqual(1_000_000)
    })

    test('rejects a goal-dropping cancel at the exact final-day boundary', () => {
      const contract = createCampaign(2_000_000, CREATION_TIME + 2 * MIN_CAMPAIGN_DURATION_SECONDS)
      const backerA = ctx.any.account()
      const backerB = ctx.any.account()
      const txidA = pledgeAs(contract, backerA, 1_000_000)
      pledgeAs(contract, backerB, 1_000_000)
      ctx.ledger.patchGlobalData({ latestTimestamp: CREATION_TIME + MIN_CAMPAIGN_DURATION_SECONDS })

      const blob = oracle.pathBlob(0)
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: contract, sender: backerA })]).execute(() => {
        expect(() => {
          contract.cancelPledge(0, 1_000_000, Bytes(Buffer.from(txidA, 'hex'), { length: 32 }), Bytes(blob))
        }).toThrow('cancel would drop below goal in the final day')
      })
      expect(contract.raised.value).toStrictEqual(2_000_000)
    })

    test('rejects spends with malformed inputs', () => {
      const contract = createCampaign()
      const backer = ctx.any.account()
      const txid = pledgeAs(contract, backer, 1_000_000)
      const blob = oracle.pathBlob(0)
      const scope = () => ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: contract, sender: backer })])

      scope().execute(() => {
        expect(() => {
          contract.cancelPledge(0, 0, Bytes(Buffer.from(txid, 'hex'), { length: 32 }), Bytes(blob))
        }).toThrow('amount must be greater than zero')
      })
      scope().execute(() => {
        expect(() => {
          contract.cancelPledge(7, 1_000_000, Bytes(Buffer.from(txid, 'hex'), { length: 32 }), Bytes(blob))
        }).toThrow('unknown position')
      })
      scope().execute(() => {
        expect(() => {
          contract.cancelPledge(0, 1_000_000, Bytes(Buffer.from(txid, 'hex'), { length: 32 }), Bytes(Buffer.alloc(31)))
        }).toThrow('bad path length')
      })
      scope().execute(() => {
        expect(() => {
          contract.cancelPledge(
            0,
            1_000_000,
            Bytes(Buffer.from(txid, 'hex'), { length: 32 }),
            Bytes(Buffer.alloc((MAX_PATH_ELEMENTS + 1) * 32)),
          )
        }).toThrow('bad path length')
      })
    })
  })

  describe('refund', () => {
    test('rejects a refund before the deadline', () => {
      const contract = createCampaign()
      expect(() => {
        contract.refund(0, 100, Bytes(Buffer.alloc(32), { length: 32 }), Bytes(new Uint8Array()))
      }).toThrow('deadline has not passed')
    })

    test('rejects a refund when the goal was reached', () => {
      const contract = createCampaign(Number(MIN_GOAL_MICRO_ALGOS), DEADLINE)
      contract.raised.value = Uint64(MIN_GOAL_MICRO_ALGOS)
      ctx.ledger.patchGlobalData({ latestTimestamp: DEADLINE })
      expect(() => {
        contract.refund(0, 100, Bytes(Buffer.alloc(32), { length: 32 }), Bytes(new Uint8Array()))
      }).toThrow('goal was reached, no refunds')
    })

    test('rejects a refund on a claimed campaign', () => {
      const contract = createCampaign()
      contract.status.value = STATUS_CLAIMED
      ctx.ledger.patchGlobalData({ latestTimestamp: DEADLINE })
      expect(() => {
        contract.refund(0, 100, Bytes(Buffer.alloc(32), { length: 32 }), Bytes(new Uint8Array()))
      }).toThrow('campaign is not refundable')
    })

    test('refunds non-sequentially after the deadline, flipping to failed once', () => {
      const contract = createCampaign()
      const backerA = ctx.any.account()
      const backerB = ctx.any.account()
      const txidA1 = pledgeAs(contract, backerA, 1_000_000)
      const txidB = pledgeAs(contract, backerB, 2_000_000)
      const txidA2 = pledgeAs(contract, backerA, 1_000_000)
      ctx.ledger.patchGlobalData({ latestTimestamp: DEADLINE })

      // k=2: r=0 with a higher peak (exercises hasTop); k=1,0: r=1, c=1. The oracle advances after every null.
      spendAs(contract, backerA, 2, 1_000_000, txidA2, 'refund')
      expect(contract.status.value).toStrictEqual(STATUS_FAILED)
      spendAs(contract, backerB, 1, 2_000_000, txidB, 'refund')
      spendAs(contract, backerA, 0, 1_000_000, txidA1, 'refund')
      expect(contract.raised.value).toStrictEqual(0)
      expect(contract.n.value).toStrictEqual(3)
    })
  })

  test('refunds at N=524,287 within the 16-inner-transaction limit', () => {
    const contract = createCampaign()
    const backer = ctx.any.account()
    const amount = Uint64(MIN_PLEDGE_MICRO_ALGOS)
    const txid = 'ab'.repeat(32)
    const bulk = oracle.bulk(MAX_TREE_SIZE, { k: 0, backer: accountHex(backer), amount: MIN_PLEDGE_MICRO_ALGOS, txid })
    const bulkPath = bulk.path
    expect([bulkPath.siblings.length, bulkPath.lower.length]).toStrictEqual([18, 18])
    ctx.ledger.setGlobalState(contract, Bytes('n'), MAX_TREE_SIZE)
    ctx.ledger.setGlobalState(contract, Bytes('root'), Bytes(Buffer.from(bulk.root, 'hex')))
    ctx.ledger.setGlobalState(contract, Bytes('raised'), amount)
    ctx.ledger.patchGlobalData({ latestTimestamp: DEADLINE + 1 })
    const blob = Buffer.concat([
      ...bulkPath.siblings.map((s) => Buffer.from(s, 'hex')),
      ...(bulkPath.top === '' ? [] : [Buffer.from(bulkPath.top, 'hex')]),
      ...bulkPath.lower.map((s) => Buffer.from(s, 'hex')),
    ])
    ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: contract, sender: backer })]).execute(() => {
      contract.refund(0, amount, Bytes(Buffer.from(txid, 'hex'), { length: 32 }), Bytes(blob))
    })

    // The offline emulator does not enforce the 700-op base budget; the SDK's zero-headroom bound funds 15 takes, so the contract requests 14 (plus payBack and payment = 16).
    const required = 250 * (bulkPath.siblings.length + bulkPath.lower.length) + 700
    // The Puya transformer makes `/` integer division in this spec; count the takes with a loop.
    let funded = 0
    while (funded * 670 < required + 12) funded += 1
    let takes = 0
    while (takes * 675 < required + 12 - 487) takes += 1
    expect(funded).toStrictEqual(15)
    expect(takes).toStrictEqual(14)
    expect(takes + 2).toBeLessThanOrEqual(16)
    expect(contract.n.value).toStrictEqual(MAX_TREE_SIZE)
    expect(contract.raised.value).toStrictEqual(0)
  })

  describe('claim', () => {
    test('rejects a non-creator caller', () => {
      const contract = createCampaign()
      const other = ctx.any.account()
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: contract, sender: other })]).execute(() => {
        expect(() => {
          contract.claim()
        }).toThrow('only the creator can claim')
      })
    })

    test('rejects a claim before the deadline', () => {
      const contract = createCampaign()
      expect(() => {
        contract.claim()
      }).toThrow('deadline has not passed')
    })

    test('rejects a claim below the goal', () => {
      const contract = createCampaign()
      ctx.ledger.patchGlobalData({ latestTimestamp: DEADLINE })
      expect(() => {
        contract.claim()
      }).toThrow('goal not reached')
    })

    test('rejects a second claim', () => {
      const contract = createCampaign(Number(MIN_GOAL_MICRO_ALGOS), DEADLINE)
      contract.raised.value = Uint64(MIN_GOAL_MICRO_ALGOS)
      contract.status.value = STATUS_CLAIMED
      ctx.ledger.patchGlobalData({ latestTimestamp: DEADLINE })
      expect(() => {
        contract.claim()
      }).toThrow('campaign is not open')
    })

    test('claims a funded campaign end to end', () => {
      const contract = createCampaign(2_000_000, DEADLINE)
      const backer = ctx.any.account()
      pledgeAs(contract, backer, 1_000_000)
      pledgeAs(contract, backer, 1_000_000)
      ctx.ledger.patchGlobalData({ latestTimestamp: DEADLINE })
      contract.claim()

      expect(contract.status.value).toStrictEqual(STATUS_CLAIMED)
      expect(firstInnerSelector()).toStrictEqual('f8c4e0cb')
    })
  })

  describe('delete', () => {
    function deleteScope(contract: Campaign, sender: Account) {
      return ctx.txn.createScope([
        ctx.any.txn.applicationCall({ appId: contract, sender, onCompletion: OnCompleteAction.DeleteApplication }),
      ])
    }

    /**
     * The required `[Registry.unregister, Campaign.delete]` group for a Registry-bound vault.
     *
     * @param contract The campaign.
     * @param registryApp The Registry app the vault points at.
     * @param sender The creator.
     * @returns The two group transactions.
     */
    function deleteGroup(contract: Campaign, registryApp: ReturnType<typeof ctx.any.application>, sender = ctx.defaultSender) {
      const campaignId = toExternalValue(ctx.ledger.getApplicationForContract(contract).id)
      return [
        ctx.any.txn.applicationCall({ appId: registryApp, sender, appArgs: [REGISTRY_UNREGISTER_SELECTOR, toU64(campaignId)] }),
        ctx.any.txn.applicationCall({ appId: contract, sender, onCompletion: OnCompleteAction.DeleteApplication }),
      ]
    }

    test('requires the Registry unregister immediately before delete', () => {
      const { contract, registryApp } = createCampaignWithRegistry()
      ctx.txn.createScope(deleteGroup(contract, registryApp), 1).execute(() => {
        contract.delete()
      })

      expect(firstInnerSelector()).toStrictEqual('09200848')
    })

    test('rejects a raw delete when the vault has a Registry binding', () => {
      const { contract } = createCampaignWithRegistry()
      deleteScope(contract, ctx.defaultSender).execute(() => {
        expect(() => {
          contract.delete()
        }).toThrow('unregister must precede delete')
      })
    })

    test('rejects an unregister for another campaign', () => {
      const { contract, registryApp } = createCampaignWithRegistry()
      const wrong = ctx.any.txn.applicationCall({
        appId: registryApp,
        sender: ctx.defaultSender,
        appArgs: [REGISTRY_UNREGISTER_SELECTOR, toU64(999_999)],
      })
      ctx.txn
        .createScope(
          [
            wrong,
            ctx.any.txn.applicationCall({ appId: contract, sender: ctx.defaultSender, onCompletion: OnCompleteAction.DeleteApplication }),
          ],
          1,
        )
        .execute(() => {
          expect(() => {
            contract.delete()
          }).toThrow('unregister app mismatch')
        })
    })

    test('rejects a ClearState unregister before delete', () => {
      const { contract, registryApp } = createCampaignWithRegistry()
      const campaignId = toExternalValue(ctx.ledger.getApplicationForContract(contract).id)
      const wrong = ctx.any.txn.applicationCall({
        appId: registryApp,
        sender: ctx.defaultSender,
        onCompletion: OnCompleteAction.ClearState,
        appArgs: [REGISTRY_UNREGISTER_SELECTOR, toU64(campaignId)],
      })
      ctx.txn
        .createScope(
          [
            wrong,
            ctx.any.txn.applicationCall({ appId: contract, sender: ctx.defaultSender, onCompletion: OnCompleteAction.DeleteApplication }),
          ],
          1,
        )
        .execute(() => {
          expect(() => {
            contract.delete()
          }).toThrow('unregister must be a NoOp call')
        })
    })

    test('rejects a non-creator caller', () => {
      const contract = createCampaign()
      const other = ctx.any.account()
      deleteScope(contract, other).execute(() => {
        expect(() => {
          contract.delete()
        }).toThrow('only the creator can delete')
      })
    })

    test('rejects deleting a campaign with live pledges', () => {
      const contract = createCampaign()
      const backer = ctx.any.account()
      pledgeAs(contract, backer, 1_000_000)
      deleteScope(contract, ctx.defaultSender).execute(() => {
        expect(() => {
          contract.delete()
        }).toThrow('cannot delete a campaign with live pledges')
      })
    })

    test('deletes a cap-saturated campaign before the deadline', () => {
      const contract = createCampaign()
      contract.n.value = Number(MAX_TREE_SIZE)
      contract.raised.value = Uint64(MIN_PLEDGE_MICRO_ALGOS)
      deleteScope(contract, ctx.defaultSender).execute(() => {
        contract.delete()
      })

      expect(contract.status.value).toStrictEqual(STATUS_FAILED)
      expect(firstInnerSelector()).toStrictEqual('09200848')
    })

    test('deletes a cap-saturated campaign with a Registry binding before the deadline', () => {
      const { contract, registryApp } = createCampaignWithRegistry()
      contract.n.value = Number(MAX_TREE_SIZE)
      contract.raised.value = Uint64(MIN_PLEDGE_MICRO_ALGOS)
      ctx.txn.createScope(deleteGroup(contract, registryApp), 1).execute(() => {
        contract.delete()
      })

      expect(contract.status.value).toStrictEqual(STATUS_FAILED)
      expect(firstInnerSelector()).toStrictEqual('09200848')
    })

    test('rejects deleting a cap-saturated campaign that reached its goal', () => {
      const contract = createCampaign()
      contract.n.value = Number(MAX_TREE_SIZE)
      contract.raised.value = GOAL
      deleteScope(contract, ctx.defaultSender).execute(() => {
        expect(() => {
          contract.delete()
        }).toThrow('cannot delete a campaign with live pledges')
      })
    })

    test('deletes a pristine campaign, settling (a no-op with no box)', () => {
      const contract = createCampaign()
      deleteScope(contract, ctx.defaultSender).execute(() => {
        contract.delete()
      })

      // Settle runs unconditionally for non-claimed campaigns (a no-op here); then the escrow closes.
      expect(firstInnerSelector()).toStrictEqual('09200848')
      const inner = ctx.txn.lastGroup.lastItxnGroup().getPaymentInnerTxn()
      expect(inner.receiver).toStrictEqual(ctx.defaultSender)
    })

    test('allows deleting a pristine scheduled campaign before startsAt', () => {
      const startsAt = CREATION_TIME + 3_600
      const contract = createCampaign(GOAL, startsAt + MIN_CAMPAIGN_DURATION_SECONDS, startsAt)
      deleteScope(contract, ctx.defaultSender).execute(() => {
        contract.delete()
      })
      expect(contract.status.value).toStrictEqual(STATUS_OPEN)
    })

    test('notifies the vault on a claimed campaign', () => {
      const contract = createCampaign(Number(MIN_GOAL_MICRO_ALGOS), DEADLINE)
      contract.raised.value = Uint64(MIN_GOAL_MICRO_ALGOS)
      contract.status.value = STATUS_CLAIMED
      ctx.ledger.patchGlobalData({ latestTimestamp: DEADLINE })
      deleteScope(contract, ctx.defaultSender).execute(() => {
        contract.delete()
      })

      expect(firstInnerSelector()).toStrictEqual('87060e1d')
    })

    test('settles the vault on a failed campaign', () => {
      const contract = createCampaign()
      const backer = ctx.any.account()
      pledgeAs(contract, backer, 1_000_000)
      ctx.ledger.patchGlobalData({ latestTimestamp: DEADLINE })
      deleteScope(contract, ctx.defaultSender).execute(() => {
        contract.delete()
      })

      expect(contract.status.value).toStrictEqual(STATUS_FAILED)
      expect(firstInnerSelector()).toStrictEqual('09200848')
    })

    test('settles the vault on an open campaign with everything cancelled', () => {
      const contract = createCampaign()
      const backer = ctx.any.account()
      const txid = pledgeAs(contract, backer, 1_000_000)
      spendAs(contract, backer, 0, 1_000_000, txid, 'cancelPledge')
      deleteScope(contract, ctx.defaultSender).execute(() => {
        contract.delete()
      })

      expect(firstInnerSelector()).toStrictEqual('09200848')
    })
  })

  describe('abort', () => {
    test('rejects a non-creator caller', () => {
      const contract = createCampaign()
      const stranger = ctx.any.account()
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: contract, sender: stranger })]).execute(() => {
        expect(() => {
          contract.abort()
        }).toThrow('only the creator can abort')
      })
    })

    test('rejects an abort at or after the deadline', () => {
      const contract = createCampaign()
      ctx.ledger.patchGlobalData({ latestTimestamp: DEADLINE })
      expect(() => {
        contract.abort()
      }).toThrow('deadline has passed')
    })

    test('rejects an abort on a non-open campaign', () => {
      const contract = createCampaign()
      contract.abort()
      expect(() => {
        contract.abort()
      }).toThrow('campaign is not open')
    })

    test('aborts a scheduled campaign before its start time', () => {
      const startsAt = CREATION_TIME + 3_600
      const contract = createCampaign(GOAL, startsAt + MIN_CAMPAIGN_DURATION_SECONDS, startsAt)

      contract.abort()

      expect(contract.status.value).toStrictEqual(STATUS_FAILED)
      expect(firstInnerSelector()).toStrictEqual('09200848')
    })

    test('aborts an open campaign before deadline even when funded, settles vault, and allows delete', () => {
      const contract = createCampaign()
      const backer = ctx.any.account()
      pledgeAs(contract, backer, GOAL)
      expect(contract.raised.value).toStrictEqual(GOAL)

      contract.abort()

      expect(contract.status.value).toStrictEqual(STATUS_FAILED)
      expect(firstInnerSelector()).toStrictEqual('09200848')

      // Post-abort: repeat abort, pledge, cancelPledge, and claim all reject; delete succeeds immediately.
      expect(() => {
        contract.abort()
      }).toThrow('campaign is not open')
      expect(() => {
        pledgeAs(contract, backer, GOAL)
      }).toThrow('campaign is not open')
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: contract, sender: backer })]).execute(() => {
        expect(() => {
          contract.cancelPledge(0, GOAL, Bytes(Buffer.alloc(32), { length: 32 }), Bytes())
        }).toThrow('campaign is not open')
      })
      ctx.ledger.patchGlobalData({ latestTimestamp: DEADLINE })
      expect(() => {
        contract.claim()
      }).toThrow('campaign is not open')

      ctx.txn
        .createScope([
          ctx.any.txn.applicationCall({ appId: contract, sender: ctx.defaultSender, onCompletion: OnCompleteAction.DeleteApplication }),
        ])
        .execute(() => {
          contract.delete()
        })
      expect(contract.status.value).toStrictEqual(STATUS_FAILED)
    })
  })

  describe('top-level only', () => {
    test('rejects an inner create', () => {
      const contract = ctx.contract.create(Campaign)
      ctx.ledger.patchGlobalData({ callerApplicationId: 42 })
      expect(() => {
        contract.create(vaultApp(), TITLE, METADATA_URI, GOAL, DEADLINE, 0, 0)
      }).toThrow('must be called from the top level')
    })

    test('rejects an inner pledge', () => {
      const contract = createCampaign()
      ctx.ledger.patchGlobalData({ callerApplicationId: 42 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: contract, sender: ctx.defaultSender })]).execute(() => {
        expect(() => {
          contract.pledge(ctx.any.txn.payment(), Bytes())
        }).toThrow('must be called from the top level')
      })
    })

    test('rejects an inner cancelPledge', () => {
      const contract = createCampaign()
      ctx.ledger.patchGlobalData({ callerApplicationId: 42 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: contract, sender: ctx.defaultSender })]).execute(() => {
        expect(() => {
          contract.cancelPledge(0, 1, Bytes(Buffer.alloc(32), { length: 32 }), Bytes())
        }).toThrow('must be called from the top level')
      })
    })

    test('rejects an inner refund', () => {
      const contract = createCampaign()
      ctx.ledger.patchGlobalData({ callerApplicationId: 42 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: contract, sender: ctx.defaultSender })]).execute(() => {
        expect(() => {
          contract.refund(0, 1, Bytes(Buffer.alloc(32), { length: 32 }), Bytes())
        }).toThrow('must be called from the top level')
      })
    })

    test('rejects an inner claim', () => {
      const contract = createCampaign()
      ctx.ledger.patchGlobalData({ callerApplicationId: 42 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: contract, sender: ctx.defaultSender })]).execute(() => {
        expect(() => {
          contract.claim()
        }).toThrow('must be called from the top level')
      })
    })

    test('rejects an inner abort', () => {
      const contract = createCampaign()
      ctx.ledger.patchGlobalData({ callerApplicationId: 42 })
      ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: contract, sender: ctx.defaultSender })]).execute(() => {
        expect(() => {
          contract.abort()
        }).toThrow('must be called from the top level')
      })
    })

    test('rejects an inner delete', () => {
      const contract = createCampaign()
      ctx.ledger.patchGlobalData({ callerApplicationId: 42 })
      const call = ctx.any.txn.applicationCall({
        appId: contract,
        sender: ctx.defaultSender,
        onCompletion: OnCompleteAction.DeleteApplication,
      })
      ctx.txn.createScope([call]).execute(() => {
        expect(() => {
          contract.delete()
        }).toThrow('must be called from the top level')
      })
    })
  })

  /**
   * Spend a leaf via `cancelPledge`/`refund`, asserting root/n/raised against the oracle at every step.
   *
   * @param contract The campaign to spend from.
   * @param backer The leaf owner (rebuilt leaf binds the caller).
   * @param k Leaf position.
   * @param amount Pledged amount committed by the leaf.
   * @param txid Pledge payment TxID (hex).
   * @param method Which spend entry point to exercise.
   */
  function spendAs(contract: Campaign, backer: Account, k: number, amount: number, txid: string, method: 'cancelPledge' | 'refund'): void {
    const blob = oracle.pathBlob(k)
    ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: contract, sender: backer })]).execute(() => {
      if (method === 'cancelPledge') {
        contract.cancelPledge(k, amount, Bytes(Buffer.from(txid, 'hex'), { length: 32 }), Bytes(blob))
      } else {
        contract.refund(k, amount, Bytes(Buffer.from(txid, 'hex'), { length: 32 }), Bytes(blob))
      }
    })
    const expected = oracle.spend(k, BigInt(amount))
    expect(contract.n.value).toStrictEqual(expected.n)
    expect(rootHex(contract)).toStrictEqual(expected.root)
    expect(contract.raised.value).toStrictEqual(expected.raised)
  }
})

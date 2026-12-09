import type { TreeHash } from '@kasakame/utils/testing'
import { append, buildNodes, hash, leaf, nullify, pathOf, peaks, toHex } from '@kasakame/utils/testing'
import { encodeAddress } from 'algosdk'
import fs from 'node:fs'
import path from 'node:path'

const OUT_PATH = path.resolve(import.meta.dirname, '../src/claim-tree/claim-tree.vectors.ts')

/** A step of the fixed generation script. */
type ScriptOp = { kind: 'pledge'; name: string; amount: bigint } | { kind: 'null'; k: number }

/** The fixed pledge/null scenario; backers, amounts, and txids derive from names and counters. */
const SCRIPT: ScriptOp[] = [
  { kind: 'pledge', name: 'A', amount: 3_000_000n },
  { kind: 'pledge', name: 'B', amount: 1_000_000n },
  { kind: 'pledge', name: 'A', amount: 2_000_000n },
  { kind: 'pledge', name: 'C', amount: 1_000_000n },
  { kind: 'pledge', name: 'D', amount: 5_000_000n },
  { kind: 'pledge', name: 'E', amount: 500n },
  { kind: 'pledge', name: 'F', amount: 7_000_000n },
  { kind: 'pledge', name: 'G', amount: 250_000n },
  { kind: 'null', k: 5 },
  { kind: 'null', k: 0 },
  { kind: 'null', k: 7 },
  { kind: 'null', k: 3 },
  { kind: 'pledge', name: 'H', amount: 1_000_000n },
  { kind: 'pledge', name: 'I', amount: 4_000_000n },
  { kind: 'null', k: 9 },
  { kind: 'null', k: 1 },
  { kind: 'null', k: 4 },
]

interface LeafRecord {
  backer: TreeHash
  amount: bigint
  txid: TreeHash
}

interface Expect {
  n: number
  root: string
  raised: string
}

interface AppendStep {
  op: 'append'
  backerPubkey: string
  backerAddress: string
  amount: string
  txid: string
  expect: Expect
  frontier: string[]
}

interface NullStep {
  op: 'null'
  k: number
  amount: string
  path: { siblings: string[]; top: string | null; lower: string[] }
  expect: Expect
}

type Step = AppendStep | NullStep

function pubkey(name: string): TreeHash {
  return hash(Buffer.from(`claimtree-backer-${name}`))
}

function txid(index: number): TreeHash {
  return hash(Buffer.from(`claimtree-tx-${index.toString()}`))
}

function main(): void {
  let leaves: TreeHash[] = []
  let raised = 0n
  let txCounter = 0
  const records: LeafRecord[] = []
  const steps: Step[] = []

  for (const op of SCRIPT) {
    if (op.kind === 'pledge') {
      const tx = txid(txCounter)
      txCounter += 1
      const backer = pubkey(op.name)
      const frontier = peaks(leaves.length, buildNodes(leaves)).map(toHex)
      const { leaves: nextLeaves, root } = append(leaves, leaf(backer, op.amount, tx))
      leaves = nextLeaves
      raised += op.amount
      records.push({ backer, amount: op.amount, txid: tx })
      steps.push({
        op: 'append',
        backerPubkey: toHex(backer),
        backerAddress: encodeAddress(backer),
        amount: op.amount.toString(),
        txid: toHex(tx),
        expect: { n: leaves.length, root: toHex(root), raised: raised.toString() },
        frontier,
      })
    } else {
      const record = records[op.k]
      if (record === undefined) throw new Error(`null position out of range: ${op.k.toString()}`)
      const refundPath = pathOf(op.k, leaves)
      const { leaves: nextLeaves, root } = nullify(op.k, leaves)
      leaves = nextLeaves
      raised -= record.amount
      steps.push({
        op: 'null',
        k: op.k,
        amount: record.amount.toString(),
        path: {
          siblings: refundPath.siblings.map(toHex),
          top: refundPath.top === null ? null : toHex(refundPath.top),
          lower: refundPath.lower.map(toHex),
        },
        expect: { n: leaves.length, root: toHex(root), raised: raised.toString() },
      })
    }
  }

  const payload = {
    meta: {
      hash: 'sha512_256',
      generator: 'scripts/generate-claimtree-vectors.ts (deterministic seeds, no randomness)',
      leaf: 'H(0x01 ‖ backer ‖ amount-be64 ‖ txid)',
    },
    steps,
  }
  const header =
    '/**\n' +
    ' * Committed claim-tree test vectors - DO NOT EDIT. Regenerate with node scripts/generate-claimtree-vectors.ts.\n' +
    ' */\n' +
    'export interface ClaimTreeVectorExpect {\n' +
    '  n: number\n' +
    '  root: string\n' +
    '  raised: string\n' +
    '}\n' +
    'export interface ClaimTreeVectorAppendStep {\n' +
    "  op: 'append'\n" +
    '  backerPubkey: string\n' +
    '  backerAddress: string\n' +
    '  amount: string\n' +
    '  txid: string\n' +
    '  expect: ClaimTreeVectorExpect\n' +
    '  frontier: string[]\n' +
    '}\n' +
    'export interface ClaimTreeVectorNullStep {\n' +
    "  op: 'null'\n" +
    '  k: number\n' +
    '  amount: string\n' +
    '  path: { siblings: string[]; top: string | null; lower: string[] }\n' +
    '  expect: ClaimTreeVectorExpect\n' +
    '}\n' +
    'export type ClaimTreeVectorStep = ClaimTreeVectorAppendStep | ClaimTreeVectorNullStep\n' +
    'export interface ClaimTreeVectorMeta {\n' +
    '  hash: string\n' +
    '  generator: string\n' +
    '  leaf: string\n' +
    '}\n' +
    'export const CLAIM_TREE_VECTORS: { meta: ClaimTreeVectorMeta; steps: ClaimTreeVectorStep[] } = '
  fs.writeFileSync(OUT_PATH, `${header + JSON.stringify(payload, null, 2)} as const\n`)
  console.log(`wrote ${OUT_PATH} (${steps.length.toString()} steps)`)
}

main()

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** The oracle's view of a campaign tree. */
export interface OracleState {
  n: number
  root: string
  raised: number
}

/** A leaf's refund path as the oracle emits it. */
export interface OraclePath {
  siblings: string[]
  top: string | null
  lower: string[]
}

/** The frontier peaks before an append. */
export interface OracleFrontier {
  peaks: string[]
}

/** A synthetic tree from the oracle, with a leaf path when one is set. */
export interface OracleBulk {
  n: number
  root: string
  peaks: string[]
  path: { siblings: string[]; top: string; lower: string[] }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function isOracleState(value: unknown): value is OracleState {
  return isRecord(value) && typeof value['n'] === 'number' && typeof value['root'] === 'string' && typeof value['raised'] === 'number'
}

function parseState(value: unknown): OracleState {
  if (!isOracleState(value)) throw new Error('unexpected oracle state payload')
  return value
}

function isOracleFrontier(value: unknown): value is OracleFrontier {
  return isRecord(value) && isStringArray(value['peaks'])
}

function isOraclePath(value: unknown): value is OraclePath {
  return (
    isRecord(value) &&
    isStringArray(value['siblings']) &&
    (value['top'] === null || typeof value['top'] === 'string') &&
    isStringArray(value['lower'])
  )
}

function parseBulk(value: unknown): OracleBulk {
  if (!isRecord(value) || typeof value['n'] !== 'number' || typeof value['root'] !== 'string' || !isStringArray(value['peaks'])) {
    throw new Error('unexpected oracle bulk payload')
  }
  const rawPath = value['path']
  let leafPath: OracleBulk['path'] = { siblings: [], top: '', lower: [] }
  if (rawPath !== undefined) {
    if (!isOraclePath(rawPath)) throw new Error('unexpected oracle bulk path payload')
    leafPath = { siblings: rawPath.siblings, top: rawPath.top ?? '', lower: rawPath.lower }
  }
  return { n: value['n'], root: value['root'], peaks: value['peaks'], path: leafPath }
}

/**
 * One reference-oracle tree (`oracle.py`) with its own state file, so campaigns stay independent.
 */
export class ClaimTreeOracle {
  private readonly file: string

  constructor(prefix = 'claimtree-it-') {
    this.file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), prefix)), 'state.json')
    this.cmd('init', isOracleState)
  }

  private cmd<T>(command: string, parse: (value: unknown) => T, ...args: string[]): T {
    const out = execFileSync('python3', [path.resolve(__dirname, 'oracle.py'), this.file, command, ...args], {
      encoding: 'utf8',
    })
    return parse(JSON.parse(out))
  }

  /**
   * Return the current frontier peaks.
   *
   * @returns The current frontier peaks.
   */
  frontier(): OracleFrontier {
    return this.cmd('frontier', (value) => {
      if (!isOracleFrontier(value)) throw new Error('unexpected oracle frontier payload')
      return value
    })
  }

  /**
   * Append a leaf.
   *
   * @param backer Backer address (hex public key).
   * @param amount Pledge amount in microAlgos.
   * @param txidHex Confirmed payment TxID (hex).
   * @returns The resulting tree state.
   */
  append(backer: string, amount: bigint, txidHex: string): OracleState {
    return this.cmd('append', parseState, backer, amount.toString(), txidHex)
  }

  /**
   * Return the refund path for a leaf.
   *
   * @param k Leaf position.
   * @returns The refund path for the leaf.
   */
  path(k: number): OraclePath {
    return this.cmd(
      'path',
      (value) => {
        if (!isOraclePath(value)) throw new Error('unexpected oracle path payload')
        return value
      },
      k.toString(),
    )
  }

  /**
   * Return the refund path blob for a leaf (siblings, optional top, lower peaks).
   *
   * @param k Leaf position.
   * @returns The concatenated path bytes.
   */
  pathBlob(k: number): Buffer {
    const leaf = this.path(k)
    return Buffer.concat([
      ...leaf.siblings.map((s) => Buffer.from(s, 'hex')),
      ...(leaf.top === null ? [] : [Buffer.from(leaf.top, 'hex')]),
      ...leaf.lower.map((s) => Buffer.from(s, 'hex')),
    ])
  }

  /**
   * Mark a leaf spent.
   *
   * @param k Leaf position.
   * @param amount Amount spent in microAlgos.
   * @returns The resulting tree state.
   */
  spend(k: number, amount: bigint): OracleState {
    return this.cmd('null', parseState, k.toString(), amount.toString())
  }

  /**
   * Return the current tree state.
   *
   * @returns The current tree state.
   */
  state(): OracleState {
    return this.cmd('state', parseState)
  }

  /**
   * Build a synthetic tree of `n` zero leaves, optionally setting one leaf.
   *
   * @param n Tree size.
   * @param leaf Optional leaf to set.
   * @param leaf.k Leaf position.
   * @param leaf.backer Backer address (hex public key).
   * @param leaf.amount Pledge amount in microAlgos.
   * @param leaf.txid Confirmed payment TxID (hex).
   * @returns The synthetic tree state, with a path when a leaf is set.
   */
  bulk(n: number | bigint, leaf?: { k: number; backer: string; amount: bigint; txid: string }): OracleBulk {
    const args = [n.toString()]
    if (leaf !== undefined) args.push(leaf.k.toString(), leaf.backer, leaf.amount.toString(), leaf.txid)
    return this.cmd('bulk', parseBulk, ...args)
  }
}

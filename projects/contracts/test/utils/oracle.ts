import type { TreeHash } from '@kasakame/utils/testing'
import {
  ZERO_HASH,
  append,
  buildNodes,
  bytesEqual,
  fold,
  fromHex,
  leaf,
  nullify,
  pathOf,
  pathToHex,
  peaks,
  rootOf,
  toHex,
} from '@kasakame/utils/testing'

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

/**
 * One reference tree per campaign, evaluated in process by the shared claim-tree reference.
 */
export class ClaimTreeOracle {
  private leaves: TreeHash[] = []
  private raised = 0n

  /**
   * Return the current frontier peaks.
   *
   * @returns The current frontier peaks.
   */
  frontier(): OracleFrontier {
    return { peaks: peaks(this.leaves.length, buildNodes(this.leaves)).map(toHex) }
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
    const value = leaf(fromHex(backer), amount, fromHex(txidHex))
    const result = append(this.leaves, value)
    this.leaves = result.leaves
    this.raised += amount
    return { n: this.leaves.length, root: toHex(result.root), raised: Number(this.raised) }
  }

  /**
   * Return the refund path for a leaf.
   *
   * @param k Leaf position.
   * @returns The refund path for the leaf.
   */
  path(k: number): OraclePath {
    return pathToHex(pathOf(k, this.leaves))
  }

  /**
   * Return the refund path blob for a leaf (siblings, optional top, lower peaks).
   *
   * @param k Leaf position.
   * @returns The concatenated path bytes.
   */
  pathBlob(k: number): Buffer {
    const path = this.path(k)
    return Buffer.concat([
      ...path.siblings.map((sibling) => Buffer.from(sibling, 'hex')),
      ...(path.top === null ? [] : [Buffer.from(path.top, 'hex')]),
      ...path.lower.map((sibling) => Buffer.from(sibling, 'hex')),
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
    const result = nullify(k, this.leaves)
    if (!bytesEqual(result.root, rootOf(result.leaves))) throw new Error('null root mismatch')
    this.leaves = result.leaves
    this.raised -= amount
    return { n: this.leaves.length, root: toHex(result.root), raised: Number(this.raised) }
  }

  /**
   * Return the current tree state.
   *
   * @returns The current tree state.
   */
  state(): OracleState {
    return { n: this.leaves.length, root: toHex(rootOf(this.leaves)), raised: Number(this.raised) }
  }

  /**
   * Build a synthetic tree of `n` zero leaves, optionally setting one leaf.
   *
   * @param n Tree size.
   * @param record Optional leaf to set.
   * @param record.k Leaf position.
   * @param record.backer Backer address (hex public key).
   * @param record.amount Pledge amount in microAlgos.
   * @param record.txid Confirmed payment TxID (hex).
   * @returns The synthetic tree state, with a path when a leaf is set.
   */
  bulk(n: number | bigint, record?: { k: number; backer: string; amount: bigint; txid: string }): OracleBulk {
    const size = Number(n)
    const leaves = Array.from({ length: size }, () => ZERO_HASH)
    if (record !== undefined) {
      if (record.k < 0 || record.k >= size) throw new Error('position out of range')
      leaves[record.k] = leaf(fromHex(record.backer), record.amount, fromHex(record.txid))
    }
    const nodes = buildNodes(leaves)
    const peakValues = peaks(size, nodes)
    const result: OracleBulk = {
      n: size,
      root: toHex(peakValues.length === 0 ? ZERO_HASH : fold(peakValues)),
      peaks: peakValues.map(toHex),
      path: { siblings: [], top: '', lower: [] },
    }
    if (record !== undefined) {
      const path = pathToHex(pathOf(record.k, leaves))
      result.path = { ...path, top: path.top ?? '' }
    }
    return result
  }
}

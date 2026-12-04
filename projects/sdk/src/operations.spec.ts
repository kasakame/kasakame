import { describe, expect, it } from 'vitest'
import type * as Sdk from './index.js'
import * as sdk from './index.js'
import { OPERATIONS } from './operations.js'

type PublicFunctionName = {
  [K in keyof typeof Sdk]: (typeof Sdk)[K] extends (...args: never[]) => unknown ? K : never
}[keyof typeof Sdk]

type OperationFunction = (typeof OPERATIONS)[keyof typeof OPERATIONS]['fn']
type UnclassifiedOperationFunction = Exclude<OperationFunction, PublicFunctionName>
type AssertTrue<T extends true> = T

export type OperationFunctionsArePublic = AssertTrue<UnclassifiedOperationFunction extends never ? true : false>

// Exported callables that are not chain operations: pure math, mappers, caches, configuration, and build-only helpers.
const NON_OPERATION_FUNCTIONS = [
  'appendLeaf',
  'base32ToBytes',
  'campaignFromApplication',
  'campaignFromHeader',
  'campaignStatus',
  'classifyError',
  'clearCachedCampaigns',
  'clearTreeCache',
  'concatHashes',
  'configureSdk',
  'createLevelLogger',
  'decodeGlobalState',
  'emptyTree',
  'foldPeaks',
  'frontierForPledge',
  'getCachedCampaigns',
  'getSdkConfig',
  'hashPair',
  'leafFor',
  'nullLeaf',
  'pathBlobForRefund',
  'pathShape',
  'pledgeGroup',
  'pledgeOpUpIterations',
  'refundGroup',
  'refundOpUpIterations',
  'refundWindowEndsAt',
  'setCachedCampaigns',
  'treeFrontier',
  'treePathFor',
  'treeRoot',
  'u64be',
  'u64beDecode',
  'vaultAddress',
  'waitForIndexerCatchUp',
  'waitForIndexerRound',
  'zeroLeaf',
] as const

const operationFunctions = Object.values(OPERATIONS).map((operation) => operation.fn)
// SdkError is the one exported class; every other function export is a callable helper or an operation.
const exportedFunctions = new Map(Object.entries(sdk).filter(([name, value]) => name !== 'SdkError' && typeof value === 'function'))

describe('OPERATIONS', () => {
  it('names a distinct exported function for every operation', () => {
    expect(new Set(operationFunctions).size).toBe(operationFunctions.length)
    for (const fn of operationFunctions) {
      expect(exportedFunctions.has(fn)).toBe(true)
      expect(typeof exportedFunctions.get(fn)).toBe('function')
    }
  })

  it('classifies every public function as an operation or a non-operation helper', () => {
    expect([...exportedFunctions.keys()].sort()).toStrictEqual([...operationFunctions, ...NON_OPERATION_FUNCTIONS].sort())
  })
})

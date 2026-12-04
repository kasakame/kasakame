import { describe, expect, it } from 'vitest'
import type * as Sdk from './index.js'
import * as sdk from './index.js'
import type { OperationValidationCode } from './operations.js'
import { OPERATIONS } from './operations.js'

type PublicFunctionName = {
  [K in keyof typeof Sdk]: (typeof Sdk)[K] extends (...args: never[]) => unknown ? K : never
}[keyof typeof Sdk]

type OperationFunction = keyof typeof OPERATIONS
type UnclassifiedOperationFunction = Exclude<OperationFunction, PublicFunctionName>
type AssertTrue<T extends true> = T

export type OperationFunctionsArePublic = AssertTrue<UnclassifiedOperationFunction extends never ? true : false>

export type CreateValidationAcceptsDeployment = AssertTrue<
  'missing-bytecode' extends OperationValidationCode<'createCampaign'> ? true : false
>
export type PledgeValidationExcludesPreflight = AssertTrue<'invalid-amount' extends OperationValidationCode<'pledge'> ? false : true>
export type DeploymentValidationAcceptsMissingBytecode = AssertTrue<
  'missing-bytecode' extends OperationValidationCode<'verifyDeployment'> ? true : false
>
export type UniversalValidationAppliesEverywhere = AssertTrue<
  'sdk-not-configured' extends OperationValidationCode<'fetchChainTimestamp'> ? true : false
>

const operationFunctions = Object.keys(OPERATIONS)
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
})

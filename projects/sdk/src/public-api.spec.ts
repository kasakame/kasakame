import { describe, expect, it } from 'vitest'
import * as sdk from './index.js'
import { OPERATIONS } from './operations.js'
import type { PublicFunctionName } from './public-api.js'
import { PUBLIC_API } from './public-api.js'

type RegistryName = keyof typeof PUBLIC_API
type MissingPublicFunction = Exclude<PublicFunctionName, RegistryName>
type ExtraPublicFunction = Exclude<RegistryName, PublicFunctionName>
type AssertTrue<T extends true> = T

export type PublicApiIsComplete = AssertTrue<
  ExtraPublicFunction extends never ? (MissingPublicFunction extends never ? true : false) : false
>

const operationNames = Object.keys(OPERATIONS)
const exportedFunctions = Object.entries(sdk)
  .filter(([name, value]) => name !== 'SdkError' && typeof value === 'function')
  .map(([name]) => name)

describe('PUBLIC_API', () => {
  it('assigns one role to every public function', () => {
    expect(Object.keys(PUBLIC_API).sort()).toStrictEqual(exportedFunctions.sort())
  })

  it('maps operation roles 1:1 to the operation table', () => {
    const roleOperations = Object.entries(PUBLIC_API)
      .filter(([, role]) => role === 'operation')
      .map(([name]) => name)
    expect(roleOperations.sort()).toStrictEqual(operationNames.sort())
  })

  it('keeps non-operation roles out of the operation table', () => {
    const operationKeys = new Set(Object.keys(OPERATIONS))
    const overlaps = Object.entries(PUBLIC_API)
      .filter(([name, role]) => role !== 'operation' && operationKeys.has(name))
      .map(([name]) => name)
    expect(overlaps).toStrictEqual([])
  })

  it('assigns the span, build, config, and helper roles', () => {
    expect(PUBLIC_API.pledgeGroup).toBe('build')
    expect(PUBLIC_API.refundGroup).toBe('build')
    expect(PUBLIC_API.waitForIndexerCatchUp).toBe('span')
    expect(PUBLIC_API.waitForIndexerRound).toBe('span')
    expect(PUBLIC_API.configureSdk).toBe('config')
    expect(PUBLIC_API.getSdkConfig).toBe('config')
    expect(PUBLIC_API.createLevelLogger).toBe('config')
    expect(PUBLIC_API.hashPair).toBe('helper')
  })
})

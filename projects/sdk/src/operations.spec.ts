import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { EventSpec } from './events.js'
import { EVENTS } from './events.js'
import type * as Sdk from './index.js'
import * as sdk from './index.js'
import type { OperationEvent } from './operations.js'
import { OPERATIONS } from './operations.js'

type PublicFunctionName = {
  [K in keyof typeof Sdk]: (typeof Sdk)[K] extends (...args: never[]) => unknown ? K : never
}[keyof typeof Sdk]

type OperationFunction = keyof typeof OPERATIONS
type UnclassifiedOperationFunction = Exclude<OperationFunction, PublicFunctionName>
type AssertTrue<T extends true> = T

export type OperationFunctionsArePublic = AssertTrue<UnclassifiedOperationFunction extends never ? true : false>

const operationFunctions = Object.keys(OPERATIONS)
// SdkError is the one exported class; every other function export is a callable helper or an operation.
const exportedFunctions = new Map(Object.entries(sdk).filter(([name, value]) => name !== 'SdkError' && typeof value === 'function'))

const SRC_DIR = new URL('./', import.meta.url)

function sourceFiles(directory: URL): { path: string; source: string }[] {
  const files: { path: string; source: string }[] = []
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name === 'generated' || entry.name === 'test') continue
      files.push(...sourceFiles(new URL(`${entry.name}/`, directory)))
      continue
    }
    if (!entry.name.endsWith('.ts') || entry.name.endsWith('.spec.ts') || entry.name === 'test-fixtures.ts') continue
    const url = new URL(entry.name, directory)
    files.push({ path: fileURLToPath(url), source: readFileSync(url, 'utf8') })
  }
  return files
}

function eventSlots(operation: OperationEvent): (readonly [string, EventSpec, boolean])[] {
  const { events } = operation
  return [
    ['success', events.success, false],
    ['failure', events.failure, true],
    ...('request' in events ? [['request', events.request, false] as const] : []),
    ...('retry' in events ? [['retry', events.retry, false] as const] : []),
    ...('skip' in events ? [['skip', events.skip, false] as const] : []),
  ]
}

describe('OPERATIONS', () => {
  it('names a distinct exported function for every operation', () => {
    expect(new Set(operationFunctions).size).toBe(operationFunctions.length)
    for (const fn of operationFunctions) {
      expect(exportedFunctions.has(fn)).toBe(true)
      expect(typeof exportedFunctions.get(fn)).toBe('function')
    }
  })

  it('wires every operation slot to a lifecycle event', () => {
    const catalog = new Set<string>(Object.values(EVENTS).map((event) => event.name))
    const failures: string[] = []
    for (const [name, operation] of Object.entries(OPERATIONS)) {
      for (const [slot, event, failure] of eventSlots(operation)) {
        if (!catalog.has(event.name)) failures.push(`${name}.${slot} is not a catalog event`)
        if (event.kind !== 'lifecycle') failures.push(`${name}.${slot} is not a lifecycle event`)
        if (failure ? event.level !== 'by-error-type' : event.level === 'by-error-type') {
          failures.push(`${name}.${slot} has the wrong level`)
        }
      }
    }
    expect(failures).toStrictEqual([])
  })

  it('emits every detail and span event from production code', () => {
    const source = sourceFiles(SRC_DIR)
      .map((file) => file.source)
      .join('\n')
    const unused = Object.entries(EVENTS)
      .filter(([key, event]) => event.kind !== 'lifecycle' && !new RegExp(`EVENTS\\.${key}\\b`, 'u').test(source))
      .map(([key]) => key)
    expect(unused).toStrictEqual([])
  })

  it('calls getSdkLogger only from the runtime logger module', () => {
    const hits = sourceFiles(SRC_DIR)
      .filter((file) => file.source.includes('getSdkLogger(') && !file.path.endsWith('/runtime/log.ts'))
      .map((file) => file.path)
    expect(hits).toStrictEqual([])
  })

  it('uses registration skip reason symbols outside their owner', () => {
    const hits = sourceFiles(SRC_DIR)
      .filter((file) => file.path.includes('/transactions/') && !file.path.endsWith('/transactions/confirmation.ts'))
      .filter((file) => /'(?:no-registry|already-registered)'/u.test(file.source))
      .map((file) => file.path)
    expect(hits).toStrictEqual([])
  })
})

describe('EVENTS', () => {
  it('uses unique event names', () => {
    const names = Object.values(EVENTS).map((event) => event.name)
    expect(new Set(names).size).toBe(names.length)
  })
})

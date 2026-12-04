import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { SdkErrorCode } from './errors.js'
import { CONTRACT_ERROR_CODES_BY_METHOD, SDK_CODES, contractErrorsForMethods } from './errors.js'
import type { EventSpec } from './events.js'
import { EVENTS } from './events.js'
import type { OperationEvent } from './operations.js'
import { OPERATIONS, OPERATION_ERROR_FAMILIES, OPERATION_ROLES, UNIVERSAL_OPERATION_ERRORS, WRITE_OPERATION_ERRORS } from './operations.js'

const DOCS = readFileSync(new URL('../../../docs/sdk.md', import.meta.url), 'utf8')
const SRC_DIR = new URL('./', import.meta.url)
const ERROR_FAMILIES = new Set<string>(OPERATION_ERROR_FAMILIES)
const CONTRACT_METHODS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = CONTRACT_ERROR_CODES_BY_METHOD

function sourceFiles(directory: URL): string[] {
  const files: string[] = []
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name === 'generated' || entry.name === 'test') continue
      files.push(...sourceFiles(new URL(`${entry.name}/`, directory)))
      continue
    }
    if (
      !entry.name.endsWith('.ts') ||
      entry.name.endsWith('.spec.ts') ||
      entry.name === 'test-fixtures.ts' ||
      entry.name === 'metadata.ts'
    ) {
      continue
    }
    files.push(readFileSync(new URL(entry.name, directory), 'utf8'))
  }
  return files
}

function writesTable(): Map<string, string[]> {
  const section = DOCS.split('#### Writes and deployment\n\n| SDK call')[1]?.split('#### Detail events')[0]
  assert(section !== undefined, 'docs/sdk.md has no writes table')
  const table = new Map<string, string[]>()
  for (const line of section.split('\n')) {
    if (!line.startsWith('| `')) continue
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim())
    const [name] = cells
    assert(name !== undefined, 'writes table row is empty')
    table.set(name.replaceAll('`', ''), cells)
  }
  return table
}

function eventSlots(operation: OperationEvent): (readonly [string, EventSpec, boolean])[] {
  const { events } = operation
  return [
    ['success', events.success, false],
    ['failure', events.failure, true],
    ...('request' in events ? [['request', events.request, false] as const] : []),
    ...('retry' in events ? [['retry', events.retry, false] as const] : []),
    ...('skip' in events ? [['skip', events.skip.event, false] as const] : []),
  ]
}

function usedSdkCodes(): Set<SdkErrorCode> {
  const used = new Set<SdkErrorCode>()
  const universal: readonly (readonly SdkErrorCode[])[] = [
    ...Object.values(UNIVERSAL_OPERATION_ERRORS),
    ...Object.values(WRITE_OPERATION_ERRORS),
  ]
  for (const codes of universal) for (const code of codes) used.add(code)
  for (const operation of Object.values(OPERATIONS)) {
    const { errors }: { errors: Readonly<Record<string, readonly SdkErrorCode[]>> } = operation
    for (const [family, codes] of Object.entries(errors)) {
      if (family !== 'contract') for (const code of codes) used.add(code)
    }
  }
  return used
}

function writeRowFailures(name: string, operation: (typeof OPERATIONS)[keyof typeof OPERATIONS], row: string[] | undefined): string[] {
  if (operation.kind === 'read') return []
  if (row === undefined) return [`${name} is missing from the writes table`]
  const failures: string[] = []
  const [, requested, success, failed, skipped] = row
  if (requested !== ('request' in operation.events ? `\`${operation.events.request.name}\`` : '—')) {
    failures.push(`${name} request event does not match`)
  }
  if (!success?.includes(operation.events.success.name)) failures.push(`${name} success event does not match`)
  if (!failed?.includes(operation.events.failure.name)) failures.push(`${name} failure event does not match`)
  if (skipped !== ('skip' in operation.events ? `\`${operation.events.skip.event.name}\`` : '—')) {
    failures.push(`${name} skip event does not match`)
  }
  return failures
}

describe('src/metadata.ts', () => {
  it('keeps event names and SDK code values unique', () => {
    const eventNames = Object.values(EVENTS).map((event) => event.name)
    const codeValues = Object.values(SDK_CODES)
    expect(new Set(eventNames).size).toBe(eventNames.length)
    expect(new Set(codeValues).size).toBe(codeValues.length)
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

  it('derives contract codes from the generated method map', () => {
    const failures: string[] = []
    for (const [name, operation] of Object.entries(OPERATIONS)) {
      for (const [contract, method] of operation.contract) {
        if (CONTRACT_METHODS[contract]?.[method] === undefined) failures.push(`${name} references unknown ${contract}.${method}`)
      }
      const contractErrors = 'contract' in operation.errors ? operation.errors.contract : []
      if (JSON.stringify(contractErrors) !== JSON.stringify(contractErrorsForMethods(operation.contract))) {
        failures.push(`${name} contract codes drift from its methods`)
      }
    }
    expect(failures).toStrictEqual([])
  })

  it('declares every operation error family', () => {
    const failures = Object.entries(OPERATIONS).flatMap(([name, operation]) =>
      Object.keys(operation.errors)
        .filter((family) => !ERROR_FAMILIES.has(family))
        .map((family) => `${name} has unknown family ${family}`),
    )
    expect(failures).toStrictEqual([])
  })

  it('declares every SDK-owned code', () => {
    const used = usedSdkCodes()
    expect(Object.values(SDK_CODES).filter((code) => !used.has(code))).toStrictEqual([])
  })

  it('classifies every operation with the operation role', () => {
    expect(Object.keys(OPERATION_ROLES).sort()).toStrictEqual(Object.keys(OPERATIONS).sort())
    expect(new Set(Object.values(OPERATION_ROLES))).toStrictEqual(new Set(['operation']))
  })

  it('emits every detail and span event from production code', () => {
    const source = sourceFiles(SRC_DIR).join('\n')
    const unused = Object.entries(EVENTS)
      .filter(([key, event]) => event.kind !== 'lifecycle' && !new RegExp(`EVENTS\\.${key}\\b`, 'u').test(source))
      .map(([key]) => key)
    expect(unused).toStrictEqual([])
  })

  it('covers every event name in docs/sdk.md', () => {
    for (const event of Object.values(EVENTS)) expect(DOCS).toContain(`\`${event.name}\``)
  })

  it('matches the writes table in docs/sdk.md', () => {
    const table = writesTable()
    const failures = Object.entries(OPERATIONS).flatMap(([name, operation]) => writeRowFailures(name, operation, table.get(name)))
    expect(failures).toStrictEqual([])
  })
})

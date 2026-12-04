import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { SDK_CODES } from './errors.js'
import { EVENTS } from './events.js'
import { OPERATIONS, OPERATION_ROLES, UNIVERSAL_OPERATION_ERRORS, WRITE_OPERATION_ERRORS } from './operations.js'

interface SchemaEvent {
  name: string
  level: string
  kind: string
}

interface SchemaOperation {
  kind: string
  events: {
    request?: string
    success: string
    failure: string
    skip?: { event: string; reason: boolean }
    retry?: string
  }
  errors?: Record<string, string[]>
  contract: [string, string][]
}

interface MetadataSchema {
  enums: {
    eventLevels: string[]
    failureLevel: string
    eventKinds: string[]
    operationEventKind: string
    operationKinds: string[]
    readOperationKind: string
    writeOperationKind: string
    deploymentOperationKind: string
    operationRole: string
    errorFamilies: string[]
    derivedErrorFamily: string
  }
  events: Record<string, SchemaEvent>
  codes: Record<string, Record<string, string>>
  universal: {
    operation: Record<string, string[] | 'all'>
    write: Record<string, string[] | 'all'>
  }
  operations: Record<string, SchemaOperation>
}

// The committed schema is validated by codegen; this spec checks the generated tables match it.
// eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- test fixture mirrors sdk.schema.json.
const SCHEMA = JSON.parse(readFileSync(new URL('../sdk.schema.json', import.meta.url), 'utf8')) as MetadataSchema
const DOCS = readFileSync(new URL('../../../docs/sdk.md', import.meta.url), 'utf8')

function lookup<T>(entries: [string, T][], key: string, label: string): T {
  const entry = entries.find(([entryKey]) => entryKey === key)
  if (entry === undefined) throw new Error(`unknown ${label} ${key}`)
  return entry[1]
}

function schemaEvent(name: string): string {
  return lookup(Object.entries(SCHEMA.events), name, 'event').name
}

function codesFor(symbols: readonly string[]): string[] {
  return symbols.map((symbol) => lookup(Object.entries(SDK_CODES), symbol, 'code symbol'))
}

function universalFor(scope: Record<string, string[] | 'all'>): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(scope).map(([family, symbols]) => {
      if (symbols !== 'all') return [family, codesFor(symbols)]
      const familyCodes = SCHEMA.codes[family]
      if (familyCodes === undefined) throw new Error(`unknown code family ${family}`)
      return [family, codesFor(Object.keys(familyCodes))]
    }),
  )
}

function generatedOperation(operation: (typeof OPERATIONS)[keyof typeof OPERATIONS]): Record<string, unknown> {
  const { events } = operation
  return {
    kind: operation.kind,
    events: {
      ...('request' in events ? { request: events.request.name } : {}),
      success: events.success.name,
      failure: events.failure.name,
      ...('skip' in events ? { skip: { event: events.skip.event.name, reason: events.skip.reason } } : {}),
      ...('retry' in events ? { retry: events.retry.name } : {}),
    },
    errors: Object.fromEntries(Object.entries(operation.errors).filter(([family]) => family !== 'contract')),
    contract: operation.contract,
  }
}

function schemaOperation(operation: SchemaOperation): Record<string, unknown> {
  return {
    kind: operation.kind,
    events: {
      ...(operation.events.request === undefined ? {} : { request: schemaEvent(operation.events.request) }),
      success: schemaEvent(operation.events.success),
      failure: schemaEvent(operation.events.failure),
      ...(operation.events.skip === undefined
        ? {}
        : { skip: { event: schemaEvent(operation.events.skip.event), reason: operation.events.skip.reason } }),
      ...(operation.events.retry === undefined ? {} : { retry: schemaEvent(operation.events.retry) }),
    },
    errors: Object.fromEntries(Object.entries(operation.errors ?? {}).map(([family, symbols]) => [family, codesFor(symbols)])),
    contract: operation.contract,
  }
}

function generatedOperations(): Record<string, Record<string, unknown>> {
  return Object.fromEntries(Object.entries(OPERATIONS).map(([name, operation]) => [name, generatedOperation(operation)]))
}

function schemaOperations(): Record<string, Record<string, unknown>> {
  return Object.fromEntries(Object.entries(SCHEMA.operations).map(([name, operation]) => [name, schemaOperation(operation)]))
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

describe('sdk.schema.json', () => {
  it('generates the event catalog', () => {
    expect(EVENTS).toStrictEqual(SCHEMA.events)
  })

  it('generates one operation constant for every schema operation', () => {
    expect(generatedOperations()).toStrictEqual(schemaOperations())
  })

  it('generates the SDK code map and universal families', () => {
    const expectedCodes = Object.fromEntries(Object.entries(SCHEMA.codes).flatMap(([, family]) => Object.entries(family)))
    expect(SDK_CODES).toStrictEqual(expectedCodes)
    expect(UNIVERSAL_OPERATION_ERRORS).toStrictEqual(universalFor(SCHEMA.universal.operation))
    expect(WRITE_OPERATION_ERRORS).toStrictEqual(universalFor(SCHEMA.universal.write))
  })

  it('generates the operation role from the schema enums', () => {
    const expected = Object.fromEntries(Object.keys(SCHEMA.operations).map((name) => [name, SCHEMA.enums.operationRole]))
    expect(OPERATION_ROLES).toStrictEqual(expected)
  })

  it('covers every event name in docs/sdk.md', () => {
    for (const event of Object.values(EVENTS)) expect(DOCS).toContain(`\`${event.name}\``)
  })

  it('matches the writes table in docs/sdk.md', () => {
    const table = writesTable()
    for (const [name, operation] of Object.entries(OPERATIONS)) {
      if (operation.kind === 'read') continue
      const row = table.get(name)
      assert(row !== undefined, `docs/sdk.md writes table is missing ${name}`)
      const [, requested, success, failed, skipped] = row
      expect(requested).toBe('request' in operation.events ? `\`${operation.events.request.name}\`` : '—')
      expect(success).toContain(operation.events.success.name)
      expect(failed).toContain(operation.events.failure.name)
      expect(skipped).toBe('skip' in operation.events ? `\`${operation.events.skip.event.name}\`` : '—')
    }
  })
})

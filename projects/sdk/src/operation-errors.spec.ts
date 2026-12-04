import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { read } from './chain/reads.js'
import type { SdkErrorCode, SdkOperation } from './errors.js'
import {
  CONTRACT_CODES,
  CONTRACT_ERRORS,
  SDK_CODES,
  SDK_ERROR_CODES,
  SdkError,
  contractErrorsFor,
  contractErrorsForMethods,
  typeForCode,
} from './errors.js'
import { EVENTS } from './events.js'
import type { OperationErrors } from './operations.js'
import {
  CONTRACT_METHODS_BY_OPERATION,
  OPERATIONS,
  OPERATION_ERROR_FAMILIES,
  UNIVERSAL_OPERATION_ERROR_CODES,
  WRITE_OPERATION_ERROR_CODES,
  operationErrorCodes,
} from './operations.js'
import { send } from './transactions/submit.js'

const DOCS = readFileSync(new URL('../../../docs/sdk.md', import.meta.url), 'utf8')

function isOperationName(name: string): name is SdkOperation {
  return name in OPERATIONS
}

const OPERATION_NAMES = Object.keys(OPERATIONS).filter(isOperationName)

/** Error text that classifies to each client-side code. */
const MESSAGES: Readonly<Partial<Record<SdkErrorCode, string>>> = {
  rejected: 'transaction rejected by user',
  dismissed: 'modal_closed',
  'not-initialized': 'wallet not initialized correctly',
  expired: 'session expired',
  disconnected: 'wallet has disconnected',
  'no-signer': 'no signer found',
  unreachable: 'fetch failed',
  timeout: 'request timeout',
  'rate-limited': '429 too many requests',
  'server-error': 'server error 500',
}

function failureFor(code: SdkErrorCode): Error {
  if (typeForCode(code) === 'contract') {
    const pair = CONTRACT_ERRORS.find(([, candidate]) => candidate === code)
    if (pair === undefined) throw new Error(`no assert message for ${code}`)
    return new Error(pair[0])
  }
  const message = MESSAGES[code]
  return message === undefined ? SdkError.fromCode(code, `failure ${code}`) : new Error(message)
}

async function observe(operation: SdkOperation, failure: Error): Promise<SdkError> {
  const entry = OPERATIONS[operation]
  if (entry.kind === 'write') {
    const outcome = await send(entry, () => Promise.reject(failure))
    if (!('error' in outcome)) throw new Error('expected the write to fail')
    return outcome.error
  }
  const error = await read({ operation: entry }, () => Promise.reject(failure)).catch((caught: unknown) => caught)
  if (!(error instanceof SdkError)) throw error
  return error
}

function familyList(operation: SdkOperation): string {
  const { errors }: { errors: OperationErrors } = OPERATIONS[operation]
  const families: string[] = []
  for (const family of OPERATION_ERROR_FAMILIES) {
    const codes = errors[family]
    if (codes === undefined || codes.length === 0) continue
    families.push(family === 'contract' ? family : `${family}: ${codes.join(', ')}`)
  }
  return families.length === 0 ? 'none' : families.join('; ')
}

function methodList(operation: SdkOperation): string {
  const refs = CONTRACT_METHODS_BY_OPERATION[operation]
  return refs.length === 0 ? '-' : refs.map(([contract, method]) => `\`${contract}.${method}\``).join(', ')
}

const SRC_DIR = new URL('./', import.meta.url)
const SCHEMA_MODULES = new Set(['events.ts', 'errors.ts', 'operations.ts', 'public-api.ts'])

function sourceFiles(directory: URL): { path: string; source: string }[] {
  const files: { path: string; source: string }[] = []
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
      SCHEMA_MODULES.has(entry.name)
    ) {
      continue
    }
    const url = new URL(entry.name, directory)
    files.push({ path: fileURLToPath(url), source: readFileSync(url, 'utf8') })
  }
  return files
}

describe('contractErrorsFor', () => {
  it('returns the generated codes for one method', () => {
    expect(contractErrorsFor('Campaign', 'create')).toContain('goal-below-minimum')
    expect(contractErrorsFor('ClaimsVault', 'credit')).toContain('matching-payment-not-found-in-group')
  })

  it('merges several methods without duplicates', () => {
    const codes = contractErrorsForMethods([
      ['Campaign', 'cancelPledge'],
      ['Campaign', 'refund'],
    ])
    const expected = [...new Set([...contractErrorsFor('Campaign', 'cancelPledge'), ...contractErrorsFor('Campaign', 'refund')])]
    expect(codes).toStrictEqual(expected.sort())
    expect(codes.filter((code) => code === 'proof-does-not-match-root')).toHaveLength(1)
  })

  it('keeps SDK and contract code symbols distinct', () => {
    expect(Object.keys(SDK_CODES).filter((symbol) => symbol in CONTRACT_CODES)).toStrictEqual([])
  })
})

describe('operation error contract', () => {
  it('covers every operation with a contract-method entry', () => {
    expect(Object.keys(CONTRACT_METHODS_BY_OPERATION).sort()).toStrictEqual(OPERATION_NAMES.sort())
  })

  it('derives contract codes only from the generated methods', () => {
    for (const operation of OPERATION_NAMES) {
      const { errors }: { errors: OperationErrors } = OPERATIONS[operation]
      expect(errors.contract ?? []).toStrictEqual(contractErrorsForMethods(CONTRACT_METHODS_BY_OPERATION[operation]))
    }
  })

  it('composes the deployment error contract into createCampaign', () => {
    const create = OPERATIONS.createCampaign.errors
    const verify = OPERATIONS.verifyDeployment.errors
    for (const code of verify.validation) expect(create.validation).toContain(code)
    expect(create.registry).toStrictEqual(verify.registry)
  })

  it('declares universal families once', () => {
    for (const operation of OPERATION_NAMES) {
      const { errors }: { errors: OperationErrors } = OPERATIONS[operation]
      expect(errors.network).toBeUndefined()
      expect(errors.wallet).toBeUndefined()
      expect(errors.session).toBeUndefined()
      expect(errors.validation ?? []).not.toContain('sdk-not-configured')
    }
  })

  it('declares every code in the public union', () => {
    for (const operation of OPERATION_NAMES) {
      for (const code of operationErrorCodes(operation)) expect(SDK_ERROR_CODES).toContain(code)
    }
  })

  it('adds the universal families to every operation and wallet and session to writes', () => {
    for (const operation of OPERATION_NAMES) {
      const codes = operationErrorCodes(operation)
      for (const code of UNIVERSAL_OPERATION_ERROR_CODES) expect(codes).toContain(code)
      const isWrite = OPERATIONS[operation].kind === 'write'
      for (const code of WRITE_OPERATION_ERROR_CODES) expect(codes.includes(code)).toBe(isWrite)
    }
  })

  it('exercises every declared and universal code at the operation boundary', async () => {
    for (const operation of OPERATION_NAMES) {
      for (const code of operationErrorCodes(operation)) {
        const error = await observe(operation, failureFor(code))
        expect(error.code, `${operation} ${code}`).toBe(code)
      }
    }
  }, 30_000)

  it('keeps unknown as a codeless universal failure', async () => {
    const error = await observe('pledge', new Error('boom'))
    expect(error.type).toBe('unknown')
    expect(error.code).toBeUndefined()
  })

  it('lists every operation and its declared families in docs/sdk.md', () => {
    for (const operation of OPERATION_NAMES) {
      const row = `| \`${operation}\` | ${OPERATIONS[operation].kind} | ${familyList(operation)} | ${methodList(operation)} |`
      expect(DOCS).toContain(row)
    }
  })

  it('uses schema symbols instead of raw names in production code', () => {
    const raw = [...Object.keys(OPERATIONS), ...Object.values(EVENTS).map((event) => event.name), ...SDK_ERROR_CODES]
    const hits: string[] = []
    for (const file of sourceFiles(SRC_DIR)) {
      for (const name of raw) {
        if (file.source.includes(`'${name}'`) || file.source.includes(`"${name}"`)) {
          hits.push(`${file.path}: ${name}`)
        }
      }
    }
    expect(hits).toStrictEqual([])
  })
})

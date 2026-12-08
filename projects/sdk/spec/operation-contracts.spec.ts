import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { read } from '../src/chain/reads.js'
import type { SdkErrorCode } from '../src/codes.js'
import {
  CONTRACT_CODES,
  contractErrorsFor,
  contractErrorsForMethods,
  LOOKUP_CODES,
  NETWORK_CODES,
  REGISTRY_CODES,
  SESSION_CODES,
  STATE_CODES,
  VALIDATION_CODES,
  WALLET_CODES,
} from '../src/codes.js'
import { SdkError, typeForCode } from '../src/errors.js'
import { EVENTS } from '../src/events.js'
import { CONTRACT_ERRORS } from '../src/generated/contract-errors.js'
import type { SdkOperation } from '../src/operations.js'
import { OPERATIONS } from '../src/operations.js'
import { send } from '../src/transactions/submit.js'
import type { OperationErrors, OperationSpec } from './declarations.js'
import {
  OPERATION_ERROR_FAMILIES,
  OPERATION_SPECS,
  operationErrorCodes,
  UNIVERSAL_OPERATION_ERROR_CODES,
  WRITE_OPERATION_ERROR_CODES,
} from './declarations.js'

const ALL_CODES: readonly SdkErrorCode[] = [
  ...Object.values(CONTRACT_CODES),
  ...Object.values(VALIDATION_CODES),
  ...Object.values(LOOKUP_CODES),
  ...Object.values(STATE_CODES),
  ...Object.values(REGISTRY_CODES),
  ...Object.values(WALLET_CODES),
  ...Object.values(SESSION_CODES),
  ...Object.values(NETWORK_CODES),
].sort()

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

function specFor(operation: SdkOperation): OperationSpec {
  return OPERATION_SPECS[operation]
}

function familyList(operation: SdkOperation): string {
  const { errors, contract } = specFor(operation)
  const families: string[] = []
  for (const family of OPERATION_ERROR_FAMILIES) {
    if (family === 'state' && contract.length > 0) families.push('contract')
    const codes: readonly SdkErrorCode[] = errors[family] ?? []
    if (codes.length > 0) families.push(`${family}: ${codes.join(', ')}`)
  }
  return families.length === 0 ? 'none' : families.join('; ')
}

function methodList(operation: SdkOperation): string {
  const { contract } = specFor(operation)
  return contract.length === 0 ? '-' : contract.map(([contractName, method]) => `\`${contractName}.${method}\``).join(', ')
}

const SRC_DIR = new URL('../src/', import.meta.url)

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
      entry.name === 'operations.ts' ||
      entry.name === 'events.ts' ||
      entry.name === 'codes.ts'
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
    const sdkSymbols = Object.keys({
      ...VALIDATION_CODES,
      ...LOOKUP_CODES,
      ...STATE_CODES,
      ...REGISTRY_CODES,
      ...WALLET_CODES,
      ...SESSION_CODES,
      ...NETWORK_CODES,
    })
    expect(sdkSymbols.filter((symbol) => symbol in CONTRACT_CODES)).toStrictEqual([])
  })
})

describe('operation error contract', () => {
  it('covers every operation', () => {
    expect(Object.keys(OPERATION_SPECS).sort()).toStrictEqual(OPERATION_NAMES.sort())
  })

  it('derives contract codes only from the generated methods', () => {
    for (const operation of OPERATION_NAMES) {
      const spec = OPERATION_SPECS[operation]
      const codes = operationErrorCodes(OPERATIONS[operation])
      for (const code of contractErrorsForMethods(spec.contract)) expect(codes).toContain(code)
      expect(codes).toStrictEqual([...new Set(codes)].sort((left, right) => left.localeCompare(right)))
    }
  })

  it('composes the deployment error contract into createCampaign', () => {
    const create = OPERATION_SPECS.createCampaign.errors
    const verify = OPERATION_SPECS.verifyDeployment.errors
    for (const code of verify.validation) expect(create.validation).toContain(code)
    expect(create.registry).toStrictEqual(verify.registry)
  })

  it('declares universal families once', () => {
    for (const operation of OPERATION_NAMES) {
      const { errors }: { errors: OperationErrors } = OPERATION_SPECS[operation]
      expect(errors.network).toBeUndefined()
      expect(errors.wallet).toBeUndefined()
      expect(errors.session).toBeUndefined()
      expect(errors.validation ?? []).not.toContain('sdk-not-configured')
    }
  })

  it('declares every code in the public union', () => {
    for (const operation of OPERATION_NAMES) {
      for (const code of operationErrorCodes(OPERATIONS[operation])) expect(ALL_CODES).toContain(code)
    }
  })

  it('adds the universal families to every operation and wallet and session to writes', () => {
    for (const operation of OPERATION_NAMES) {
      const codes = operationErrorCodes(OPERATIONS[operation])
      for (const code of UNIVERSAL_OPERATION_ERROR_CODES) expect(codes).toContain(code)
      const isWrite = OPERATIONS[operation].kind === 'write'
      for (const code of WRITE_OPERATION_ERROR_CODES) expect(codes.includes(code)).toBe(isWrite)
    }
  })

  it('exercises every declared and universal code at the operation boundary', async () => {
    for (const operation of OPERATION_NAMES) {
      for (const code of operationErrorCodes(OPERATIONS[operation])) {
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

  it('uses metadata symbols instead of raw names in production code', () => {
    const raw = [...Object.keys(OPERATIONS), ...Object.values(EVENTS).map((event) => event.name), ...ALL_CODES]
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

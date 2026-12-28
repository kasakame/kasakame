import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { isRecord } from './record.ts'

type HttpMethod = 'delete' | 'get' | 'post' | 'put'
type FieldType =
  | 'boolean'
  | 'catalog-campaign-array'
  | 'catalog-sort'
  | 'catalog-status'
  | 'catalog-status-filter'
  | 'integer'
  | 'nullable-catalog-outcome'
  | 'nullable-integer'
  | 'nullable-string'
  | 'string'
  | 'string-array'
  | 'theme'
  | 'upload-kind'

const CATALOG_CAMPAIGN_FIELDS: Readonly<Record<string, FieldType>> = {
  app_id: 'string',
  creator: 'string',
  title: 'string',
  metadata_uri: 'string',
  description: 'nullable-string',
  category: 'nullable-string',
  image: 'nullable-string',
  goal: 'string',
  hard_cap: 'nullable-string',
  starts_at: 'nullable-string',
  deadline: 'string',
  status: 'catalog-status',
  outcome: 'nullable-catalog-outcome',
  raised: 'string',
  backer_count: 'integer',
  created_at: 'string',
  updated_at: 'string',
}

interface ResponseContract {
  readonly fields?: Readonly<Record<string, FieldType>>
}

interface ConsumedOperation {
  readonly method: HttpMethod
  readonly path: string
  readonly query?: Readonly<Record<string, FieldType>>
  readonly body?: Readonly<Record<string, FieldType>>
  readonly requiredBody?: readonly string[]
  readonly responses: Readonly<Record<string, ResponseContract>>
}

const CONSUMED_OPERATIONS: readonly ConsumedOperation[] = [
  {
    method: 'post',
    path: '/auth/challenge',
    body: { address: 'string' },
    requiredBody: ['address'],
    responses: { 200: { fields: { nonce: 'string' } } },
  },
  {
    method: 'post',
    path: '/auth/verify',
    body: { address: 'string', data: 'string', authenticatorData: 'string', signature: 'string' },
    requiredBody: ['address', 'data', 'authenticatorData', 'signature'],
    responses: { 200: { fields: { address: 'string' } } },
  },
  {
    method: 'post',
    path: '/auth/verify-txn',
    body: { address: 'string', signedTxn: 'string' },
    requiredBody: ['address', 'signedTxn'],
    responses: { 200: { fields: { address: 'string' } } },
  },
  {
    method: 'post',
    path: '/auth/logout',
    responses: { 200: {} },
  },
  {
    method: 'get',
    path: '/me',
    responses: { 200: { fields: { address: 'string' } } },
  },
  {
    method: 'get',
    path: '/moderation/blocked-addresses',
    responses: { 200: { fields: { addresses: 'string-array', campaign_ids: 'string-array' } } },
  },
  {
    method: 'get',
    path: '/campaigns',
    query: { limit: 'string', offset: 'string', status: 'catalog-status-filter', category: 'string', sort: 'catalog-sort' },
    responses: {
      200: { fields: { campaigns: 'catalog-campaign-array', next_offset: 'nullable-integer', stale: 'boolean' } },
    },
  },
  {
    method: 'post',
    path: '/campaigns/{appId}/sync',
    responses: { 200: { fields: CATALOG_CAMPAIGN_FIELDS }, 400: {}, 404: {}, 429: {}, 503: {} },
  },
  {
    method: 'get',
    path: '/campaigns/{appId}',
    responses: { 200: { fields: CATALOG_CAMPAIGN_FIELDS }, 404: {} },
  },
  {
    method: 'get',
    path: '/profiles',
    query: { address: 'string' },
    responses: {
      200: { fields: { display_name: 'nullable-string' } },
      404: {},
    },
  },
  {
    method: 'get',
    path: '/profiles/me',
    responses: {
      200: { fields: { display_name: 'nullable-string', avatar_cid: 'nullable-string', bio: 'nullable-string', email: 'nullable-string' } },
      404: {},
    },
  },
  {
    method: 'put',
    path: '/profiles',
    body: { display_name: 'nullable-string', avatar_cid: 'nullable-string', bio: 'nullable-string', email: 'nullable-string' },
    responses: {
      200: { fields: { display_name: 'nullable-string', avatar_cid: 'nullable-string', bio: 'nullable-string', email: 'nullable-string' } },
    },
  },
  {
    method: 'get',
    path: '/settings',
    responses: { 200: { fields: { notify_funded: 'boolean', notify_failed: 'boolean', theme: 'string' } } },
  },
  {
    method: 'put',
    path: '/settings',
    body: { notify_funded: 'boolean', notify_failed: 'boolean', theme: 'theme' },
    responses: { 200: { fields: { notify_funded: 'boolean', notify_failed: 'boolean', theme: 'string' } } },
  },
  {
    method: 'post',
    path: '/uploads',
    query: { filename: 'string', kind: 'upload-kind' },
    responses: { 200: { fields: { cid: 'string' } } },
  },
  {
    method: 'post',
    path: '/uploads/metadata',
    body: { name: 'string', description: 'string', image: 'string', category: 'string' },
    requiredBody: ['name'],
    responses: { 200: { fields: { cid: 'string' } } },
  },
]

const THEMES = ['light', 'dark', 'system'] as const
const UPLOAD_KINDS = ['cover', 'avatar'] as const
const CATALOG_STATUSES = ['live', 'ended', 'deleted'] as const
const CATALOG_STATUS_FILTERS = ['live', 'ended', 'deleted', 'funded', 'failed'] as const
const CATALOG_SORTS = ['newest', 'ending-soon', 'most-funded'] as const
const CATALOG_OUTCOMES = ['funded', 'failed', 'aborted', 'claimed'] as const
const FRONTEND_DIR = fileURLToPath(new URL('../../frontend/src/lib/backend', import.meta.url))
const OPENAPI_PATH = fileURLToPath(new URL('../openapi.yaml', import.meta.url))

interface FrontendSource {
  readonly file: string
  readonly source: string
}

interface ExtractedCall {
  readonly key: string
  readonly query: Set<string>
  readonly bodyFields: Set<string>
  readonly files: Set<string>
}

function sorted(values: Iterable<string>): string[] {
  return [...values].sort((left, right) => left.localeCompare(right))
}

function required<T>(value: T | undefined, message: string): T {
  if (value === undefined) throw new Error(message)
  return value
}

function frontendSources(): FrontendSource[] {
  return readdirSync(FRONTEND_DIR)
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.spec.ts'))
    .sort((left, right) => left.localeCompare(right))
    .map((name) => {
      const file = path.join(FRONTEND_DIR, name)
      return { file, source: readFileSync(file, 'utf8') }
    })
}

function urlText(expression: ts.Expression): string | undefined {
  if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) return expression.text
  if (ts.isTemplateExpression(expression)) {
    let { text } = expression.head
    for (const span of expression.templateSpans) {
      if (text.startsWith('/') && !text.includes('?')) text += `{${pathParam(span.expression)}}`
      text += span.literal.text
    }
    return text
  }
  return undefined
}

function pathParam(expression: ts.Expression): string {
  if (ts.isIdentifier(expression)) return expression.text
  if (
    ts.isCallExpression(expression) &&
    ts.isPropertyAccessExpression(expression.expression) &&
    ts.isIdentifier(expression.expression.expression)
  ) {
    return expression.expression.expression.text
  }
  return 'param'
}

function parseMethod(value: string): HttpMethod {
  switch (value.toLowerCase()) {
    case 'delete':
      return 'delete'
    case 'get':
      return 'get'
    case 'post':
      return 'post'
    case 'put':
      return 'put'
    default:
      throw new Error(`unsupported HTTP method: ${value}`)
  }
}

function propertyName(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) {
    return name.text
  }
  return undefined
}

function findProperty(object: ts.ObjectLiteralExpression, name: string): ts.Expression | undefined {
  for (const property of object.properties) {
    if (ts.isPropertyAssignment(property) && propertyName(property.name) === name) return property.initializer
  }
  return undefined
}

function objectLiteralFields(object: ts.ObjectLiteralExpression): string[] {
  const fields: string[] = []
  for (const property of object.properties) {
    if (ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property)) {
      const name = propertyName(property.name)
      if (name !== undefined) fields.push(name)
    }
  }
  return fields
}

function isFunctionNode(node: ts.Node): node is ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction | ts.MethodDeclaration {
  return ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node)
}

function enclosingFunction(
  node: ts.Node,
): ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction | ts.MethodDeclaration | undefined {
  return ts.findAncestor(node, isFunctionNode)
}

function variableFields(identifier: ts.Identifier, from: ts.Node): string[] {
  const root = required(enclosingFunction(from), `no enclosing function for ${identifier.text}`)
  const target = identifier.text
  const fields = new Set<string>()
  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === target &&
      node.initializer !== undefined &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      for (const field of objectLiteralFields(node.initializer)) fields.add(field)
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      ts.isIdentifier(node.left.expression) &&
      node.left.expression.text === target
    ) {
      fields.add(node.left.name.text)
    }
    if (ts.isCallExpression(node) && node.arguments.some((argument) => ts.isIdentifier(argument) && argument.text === target)) {
      for (const argument of node.arguments) {
        if (ts.isStringLiteral(argument)) fields.add(argument.text)
      }
    }
    ts.forEachChild(node, (child) => {
      if (!ts.isFunctionLike(child)) visit(child)
    })
  }
  if (root.body !== undefined) visit(root.body)
  return sorted(fields)
}

function stringifyVariable(expression: ts.Expression): ts.Identifier | undefined {
  if (!ts.isCallExpression(expression) || !ts.isPropertyAccessExpression(expression.expression)) return undefined
  const callee = expression.expression
  if (!ts.isIdentifier(callee.expression) || callee.expression.text !== 'JSON' || callee.name.text !== 'stringify') return undefined
  const [argument] = expression.arguments
  return argument !== undefined && ts.isIdentifier(argument) ? argument : undefined
}

function urlSearchParamsIdentifier(expression: ts.Expression): ts.Identifier | undefined {
  if (!ts.isTemplateExpression(expression)) return undefined
  for (const span of expression.templateSpans) {
    const candidate = span.expression
    if (
      ts.isCallExpression(candidate) &&
      ts.isPropertyAccessExpression(candidate.expression) &&
      ts.isIdentifier(candidate.expression.expression) &&
      candidate.expression.name.text === 'toString'
    ) {
      return candidate.expression.expression
    }
  }
  return undefined
}

function urlSearchParamsInitializer(expression: ts.Expression): ts.ObjectLiteralExpression | undefined {
  if (!ts.isNewExpression(expression) || !ts.isIdentifier(expression.expression) || expression.expression.text !== 'URLSearchParams') {
    return undefined
  }
  const [argument] = expression.arguments ?? []
  return argument !== undefined && ts.isObjectLiteralExpression(argument) ? argument : undefined
}

function searchParamsFields(expression: ts.Expression, from: ts.Node): string[] {
  const identifier = urlSearchParamsIdentifier(expression)
  if (identifier === undefined) return []
  const root = required(enclosingFunction(from), `no enclosing function for ${identifier.text}`)
  const fields = new Set<string>()
  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === identifier.text &&
      node.initializer !== undefined
    ) {
      const initializer = urlSearchParamsInitializer(node.initializer)
      if (initializer !== undefined) {
        for (const field of objectLiteralFields(initializer)) fields.add(field)
      }
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === identifier.text &&
      node.expression.name.text === 'set'
    ) {
      const [name] = node.arguments
      if (name !== undefined && ts.isStringLiteral(name)) fields.add(name.text)
    }
    ts.forEachChild(node, (child) => {
      if (!ts.isFunctionLike(child)) visit(child)
    })
  }
  if (root.body !== undefined) visit(root.body)
  return sorted(fields)
}

function jsonBodyFields(expression: ts.Expression | undefined): string[] {
  if (expression === undefined || !ts.isObjectLiteralExpression(expression)) return []
  const body = findProperty(expression, 'body')
  if (body === undefined) return []
  if (ts.isObjectLiteralExpression(body)) return objectLiteralFields(body)
  const variable = stringifyVariable(body)
  return variable === undefined ? [] : variableFields(variable, expression)
}

function queryFields(text: string): string[] {
  const queryIndex = text.indexOf('?')
  if (queryIndex === -1) return []
  return text
    .slice(queryIndex + 1)
    .split('&')
    .filter((part) => part !== '')
    .flatMap((part) => {
      const [name = ''] = part.split('=')
      return name === '' ? [] : [name]
    })
}

function callMethod(callee: 'backendFetch' | 'postJson', init: ts.Expression | undefined): HttpMethod {
  if (callee === 'postJson') return 'post'
  if (init === undefined || !ts.isObjectLiteralExpression(init)) return 'get'
  const methodValue = findProperty(init, 'method')
  return methodValue !== undefined && ts.isStringLiteral(methodValue) ? parseMethod(methodValue.text) : 'get'
}

function callBodyFields(callee: 'backendFetch' | 'postJson', init: ts.Expression | undefined): string[] {
  if (callee === 'backendFetch') return jsonBodyFields(init)
  return init !== undefined && ts.isObjectLiteralExpression(init) ? objectLiteralFields(init) : []
}

function extractCall(file: string, node: ts.CallExpression): ExtractedCall | undefined {
  if (!ts.isIdentifier(node.expression)) return undefined
  const callee = node.expression.text
  if (callee !== 'postJson' && callee !== 'backendFetch') return undefined
  const [urlExpression, initExpression] = node.arguments
  const text = urlExpression === undefined ? undefined : urlText(urlExpression)
  if (text?.startsWith('/') !== true) return undefined
  const queryIndex = text.indexOf('?')
  const routePath = queryIndex === -1 ? text : text.slice(0, queryIndex)
  const query = new Set(queryFields(text))
  if (urlExpression !== undefined) {
    for (const field of searchParamsFields(urlExpression, node)) query.add(field)
  }
  return {
    key: `${callMethod(callee, initExpression)} ${routePath}`,
    query,
    bodyFields: new Set(callBodyFields(callee, initExpression)),
    files: new Set([file]),
  }
}

function extractCalls(file: string, source: string): ExtractedCall[] {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const calls: ExtractedCall[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const call = extractCall(file, node)
      if (call !== undefined) calls.push(call)
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return calls
}

function extractedOperations(sources: readonly FrontendSource[]): Map<string, ExtractedCall> {
  const operations = new Map<string, ExtractedCall>()
  for (const { file, source } of sources) {
    for (const call of extractCalls(file, source)) {
      const existing = operations.get(call.key)
      if (existing === undefined) {
        operations.set(call.key, call)
        continue
      }
      for (const query of call.query) existing.query.add(query)
      for (const field of call.bodyFields) existing.bodyFields.add(field)
      existing.files.add(file)
    }
  }
  return operations
}

function recordMember(value: unknown, key: string): Record<string, unknown> | undefined {
  if (!isRecord(value)) return undefined
  const member = value[key]
  return isRecord(member) ? member : undefined
}

function matchesEnumSchema(schema: unknown, allowed: readonly string[]): boolean {
  if (!isRecord(schema) || !Array.isArray(schema['anyOf'])) return false
  const values = new Set<string>()
  for (const branch of schema['anyOf']) {
    if (!isRecord(branch) || branch['type'] !== 'string' || !Array.isArray(branch['enum'])) return false
    for (const value of branch['enum']) {
      if (typeof value !== 'string') return false
      values.add(value)
    }
  }
  return values.size === allowed.length && allowed.every((value) => values.has(value))
}

function matchesNullableOutcome(schema: unknown): boolean {
  if (!isRecord(schema) || !Array.isArray(schema['anyOf'])) return false
  const branches = schema['anyOf']
  return (
    branches.some((branch) => matchesEnumSchema(branch, CATALOG_OUTCOMES)) &&
    branches.some(
      (branch) =>
        isRecord(branch) &&
        branch['type'] === 'object' &&
        branch['nullable'] === true &&
        Array.isArray(branch['enum']) &&
        branch['enum'].length === 1 &&
        branch['enum'][0] === null,
    )
  )
}

function matchesCatalogCampaignArray(schema: unknown): boolean {
  if (!isRecord(schema) || schema['type'] !== 'array') return false
  const { items } = schema
  if (!isRecord(items) || items['additionalProperties'] !== false) return false
  const properties = recordMember(items, 'properties')
  if (properties === undefined) return false
  const requiredRaw = items['required']
  const requiredFields = Array.isArray(requiredRaw) ? requiredRaw.filter((field): field is string => typeof field === 'string') : []
  return Object.entries(CATALOG_CAMPAIGN_FIELDS).every(
    ([name, type]) => matchesFieldType(properties[name], type) && requiredFields.includes(name),
  )
}

function matchesFieldType(schema: unknown, type: FieldType): boolean {
  if (!isRecord(schema)) return false
  switch (type) {
    case 'string':
      return schema['type'] === 'string' && schema['nullable'] !== true
    case 'nullable-string':
      return schema['type'] === 'string' && schema['nullable'] === true
    case 'boolean':
      return schema['type'] === 'boolean'
    case 'string-array':
      return schema['type'] === 'array' && matchesFieldType(schema['items'], 'string')
    case 'theme':
      return matchesEnumSchema(schema, THEMES)
    case 'upload-kind':
      return matchesEnumSchema(schema, UPLOAD_KINDS)
    case 'catalog-status':
      return matchesEnumSchema(schema, CATALOG_STATUSES)
    case 'catalog-status-filter':
      return matchesEnumSchema(schema, CATALOG_STATUS_FILTERS)
    case 'catalog-sort':
      return matchesEnumSchema(schema, CATALOG_SORTS)
    case 'nullable-catalog-outcome':
      return matchesNullableOutcome(schema)
    case 'catalog-campaign-array':
      return matchesCatalogCampaignArray(schema)
    case 'integer':
      return schema['type'] === 'integer' && schema['nullable'] !== true
    case 'nullable-integer':
      return schema['type'] === 'integer' && schema['nullable'] === true
  }
}

function bodySchema(operation: Record<string, unknown>): Record<string, unknown> | undefined {
  const requestBody = recordMember(operation, 'requestBody')
  const media = recordMember(recordMember(requestBody, 'content'), 'application/json')
  return recordMember(media, 'schema')
}

function responseSchema(response: unknown): Record<string, unknown> | undefined {
  const media = recordMember(recordMember(response, 'content'), 'application/json')
  return recordMember(media, 'schema')
}

function bindingFieldName(element: ts.BindingElement): string | undefined {
  if (!ts.isIdentifier(element.name)) return undefined
  return element.propertyName === undefined ? element.name.text : propertyName(element.propertyName)
}

function responseFieldsIn(file: string, source: string): Set<string> {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const fields = new Set<string>()
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'json') {
      fields.add(node.name.text)
    }
    if (
      ts.isVariableDeclaration(node) &&
      ts.isObjectBindingPattern(node.name) &&
      node.initializer !== undefined &&
      ts.isIdentifier(node.initializer) &&
      node.initializer.text === 'json'
    ) {
      for (const element of node.name.elements) {
        const name = bindingFieldName(element)
        if (name !== undefined) fields.add(name)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return fields
}

function contractResponseFields(operation: ConsumedOperation): Set<string> {
  const fields = new Set<string>()
  for (const response of Object.values(operation.responses)) {
    for (const field of Object.keys(response.fields ?? {})) fields.add(field)
  }
  return fields
}

interface LocatedOperation {
  readonly key: string
  readonly call: ExtractedCall
  readonly openApiOperation: Record<string, unknown>
}

function locateOperation(
  operation: ConsumedOperation,
  paths: Record<string, unknown>,
  extracted: ReadonlyMap<string, ExtractedCall>,
): LocatedOperation {
  const key = `${operation.method} ${operation.path}`
  const call = required(extracted.get(key), `frontend does not call ${key}`)
  const pathItem = required(recordMember(paths, operation.path), `missing OpenAPI path ${operation.path}`)
  const openApiOperation = required(recordMember(pathItem, operation.method), `missing OpenAPI operation ${key}`)
  return { key, call, openApiOperation }
}

describe('frontend backend contract', () => {
  const document: unknown = parse(readFileSync(OPENAPI_PATH, 'utf8'))
  const paths = required(recordMember(document, 'paths'), 'openapi.yaml has no paths')
  const sources = frontendSources()
  const extracted = extractedOperations(sources)

  it('covers every backend endpoint called by the frontend client', () => {
    expect(extracted.size).toBe(CONSUMED_OPERATIONS.length)
    for (const operation of CONSUMED_OPERATIONS) {
      const { key, call, openApiOperation } = locateOperation(operation, paths, extracted)
      expect(sorted(call.query), `${key} query`).toStrictEqual(sorted(Object.keys(operation.query ?? {})))
      expect(sorted(call.bodyFields), `${key} body`).toStrictEqual(sorted(Object.keys(operation.body ?? {})))

      const parameters = Array.isArray(openApiOperation['parameters']) ? openApiOperation['parameters'].filter(isRecord) : []
      for (const [name, type] of Object.entries(operation.query ?? {})) {
        const parameter = parameters.find((entry) => entry['in'] === 'query' && entry['name'] === name)
        const schema = parameter === undefined ? undefined : parameter['schema']
        expect(matchesFieldType(schema, type), `${key} query ${name}`).toBe(true)
      }
    }
  })

  it('checks JSON body fields, required fields, and closed schemas', () => {
    const bodyOperations = CONSUMED_OPERATIONS.flatMap((operation) =>
      operation.body === undefined ? [] : [{ operation, body: operation.body }],
    )
    for (const { operation, body } of bodyOperations) {
      const { key, openApiOperation } = locateOperation(operation, paths, extracted)
      const schema = required(bodySchema(openApiOperation), `${key} body schema`)
      const properties = recordMember(schema, 'properties')
      for (const [name, type] of Object.entries(body)) {
        expect(matchesFieldType(recordMember(properties, name), type), `${key} body ${name}`).toBe(true)
      }
      expect(schema['additionalProperties'], `${key} body additionalProperties`).toBe(false)
      const requiredFieldsRaw = schema['required']
      const requiredFields = Array.isArray(requiredFieldsRaw)
        ? requiredFieldsRaw.filter((field): field is string => typeof field === 'string')
        : []
      expect(sorted(requiredFields), `${key} body required`).toStrictEqual(sorted(operation.requiredBody ?? []))
    }
  })

  it('checks response statuses, fields, and closed schemas', () => {
    for (const operation of CONSUMED_OPERATIONS) {
      const { key, openApiOperation } = locateOperation(operation, paths, extracted)
      const responses = recordMember(openApiOperation, 'responses')
      for (const [status, contract] of Object.entries(operation.responses)) {
        const response = required(recordMember(responses, status), `${key} response ${status}`)
        const responseBody = required(responseSchema(response), `${key} ${status} schema`)
        expect(responseBody['additionalProperties'], `${key} ${status} additionalProperties`).toBe(false)
        const responseProperties = recordMember(responseBody, 'properties')
        const requiredFieldsRaw = responseBody['required']
        const requiredFields = Array.isArray(requiredFieldsRaw)
          ? requiredFieldsRaw.filter((field): field is string => typeof field === 'string')
          : []
        for (const [name, type] of Object.entries(contract.fields ?? {})) {
          expect(matchesFieldType(recordMember(responseProperties, name), type), `${key} ${status} ${name}`).toBe(true)
          expect(requiredFields, `${key} ${status} ${name} required`).toContain(name)
        }
      }
    }
  })

  it('matches the response fields read by each frontend client file', () => {
    const expected = new Map(sources.map(({ file }) => [file, new Set<string>()]))
    for (const operation of CONSUMED_OPERATIONS) {
      const call = required(extracted.get(`${operation.method} ${operation.path}`), operation.path)
      const fields = contractResponseFields(operation)
      for (const file of call.files) {
        for (const field of fields) required(expected.get(file), file).add(field)
      }
    }
    for (const { file, source } of sources) {
      expect(sorted(responseFieldsIn(file, source)), `${file} response fields`).toStrictEqual(sorted(required(expected.get(file), file)))
    }
  })
})

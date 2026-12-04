import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import process from 'node:process'

const require = createRequire(import.meta.url)
const sdkDir = path.resolve(import.meta.dirname, '..')
const generatedDir = path.join(sdkDir, 'src', 'generated')
const localArtifactsDir = path.resolve(sdkDir, '../contracts/smart_contracts/artifacts')
const localContractsPackage = path.resolve(sdkDir, '../contracts/package.json')
const generatorBin = path.join(
  sdkDir,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'algokit-client-generator.cmd' : 'algokit-client-generator',
)

interface Arc56SourceInfoEntry {
  pc?: number[]
  errorMessage?: string
}

interface Arc56Spec {
  name: string
  methods: { name: string }[]
  sourceInfo?: Record<string, { sourceInfo?: Arc56SourceInfoEntry[] } | undefined>
}

interface PuyaMapEvent {
  subroutine?: string
  block?: string
  callsub?: string
}

interface PuyaMap {
  pc_events: Record<string, PuyaMapEvent>
}

function readSpec(file: string): Arc56Spec {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as Arc56Spec
}

function readPuyaMap(file: string): PuyaMap {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as PuyaMap
}

function findSpecs(root: string): string[] {
  const specs: string[] = []
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name)
    if (entry.isDirectory()) specs.push(...findSpecs(full))
    else if (entry.name.endsWith('.arc56.json')) specs.push(full)
  }
  return specs.sort()
}

/**
 * Read the released contracts version from the package manifest.
 *
 * @param packageJsonPath The installed package.json path.
 * @returns The package version.
 */
function contractsVersionFromPackage(packageJsonPath: string): string {
  const { version } = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8')) as { version?: unknown }
  if (typeof version !== 'string' || version.length === 0) {
    throw new Error(`no version in ${packageJsonPath}`)
  }
  return version
}

function releaseContractsDir(): { specsDir: string; version: string } {
  let packageJsonPath: string
  try {
    packageJsonPath = require.resolve('@kasakame/contracts/package.json')
  } catch {
    throw new Error(
      'could not resolve @kasakame/contracts - install it (npm install --no-save @kasakame/contracts@<version>) or use SDK_SPECS=local',
    )
  }
  const packageDir = path.dirname(packageJsonPath)
  return {
    specsDir: path.join(packageDir, 'dist', 'arc56'),
    version: contractsVersionFromPackage(packageJsonPath),
  }
}

const source = process.env.SDK_SPECS ?? 'release'
if (source !== 'release' && source !== 'local') {
  throw new Error(`SDK_SPECS must be "release" or "local" (got: ${source})`)
}
if (!fs.existsSync(generatorBin)) {
  throw new Error(`algokit-client-generator is not installed at ${generatorBin} - run npm install`)
}

const contracts =
  source === 'local'
    ? {
        specsDir: localArtifactsDir,
        version: contractsVersionFromPackage(localContractsPackage),
      }
    : releaseContractsDir()

if (!fs.existsSync(contracts.specsDir)) {
  throw new Error(
    `no ARC-56 specs at ${contracts.specsDir} - build the contracts first (npm run build in projects/contracts) or install @kasakame/contracts`,
  )
}

const specs = findSpecs(contracts.specsDir)
if (specs.length === 0) throw new Error(`no *.arc56.json specs found under ${contracts.specsDir}`)

const contractErrors = contractErrorsFromSpecs(specs)
const contractErrorCodesByMethod = errorCodesByMethod(specs, contracts.specsDir, contractErrors)
const contractCodes = contractCodesFromErrors([...new Set(contractErrors.map(([, code]) => code))].sort())

/**
 * Collect every contract assert message from the ARC-56 source maps.
 *
 * @param specFiles The ARC-56 spec paths.
 * @returns The unique messages, longest first so a generic simulate text matches the most specific assert.
 */
function contractErrorMessages(specFiles: string[]): string[] {
  const messages = new Set<string>()
  for (const specFile of specFiles) {
    const spec = readSpec(specFile)
    for (const program of Object.values(spec.sourceInfo ?? {})) {
      for (const entry of program?.sourceInfo ?? []) {
        if (typeof entry.errorMessage === 'string' && entry.errorMessage.length > 0) messages.add(entry.errorMessage)
      }
    }
  }
  return [...messages].sort((left, right) => right.length - left.length || left.localeCompare(right))
}

/**
 * Derive a stable code from a contract assert message.
 *
 * @param message The contract assert text.
 * @returns A lowercase hyphenated code.
 */
function slugify(message: string): string {
  return message
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, '-')
    .replaceAll(/^-+|-+$/gu, '')
}

type ContractErrorPair = readonly [message: string, code: string]

interface SchemaEvent {
  name: string
  level: string
  kind: string
}

interface SchemaOperationEvents {
  request?: string
  success: string
  failure: string
  skip?: { event: string; reason: boolean }
  retry?: string
}

interface SchemaOperation {
  kind: string
  events: SchemaOperationEvents
  errors?: Record<string, readonly string[]>
  contract: readonly (readonly [string, string])[]
}

interface SchemaEnums {
  eventLevels: readonly string[]
  failureLevel: string
  eventKinds: readonly string[]
  operationEventKind: string
  operationKinds: readonly string[]
  readOperationKind: string
  writeOperationKind: string
  deploymentOperationKind: string
  operationRole: string
  errorFamilies: readonly string[]
  derivedErrorFamily: string
}

interface MetadataSchema {
  enums: SchemaEnums
  events: Record<string, SchemaEvent>
  codes: Record<string, Record<string, string>>
  universal: {
    operation: Record<string, readonly string[]>
    write: Record<string, readonly string[]>
  }
  operations: Record<string, SchemaOperation>
}

/**
 * Capitalize the first letter of a family name.
 *
 * @param value The family name.
 * @returns The capitalized name.
 */
function upperFirst(value: string): string {
  return `${value.charAt(0).toUpperCase()}${value.slice(1)}`
}

/**
 * The generated code map constant for a family.
 *
 * @param family The error family.
 * @returns The constant name.
 */
function codeConstant(family: string): string {
  return `${family.toUpperCase()}_CODES`
}

/**
 * The generated code type for a family.
 *
 * @param family The error family.
 * @returns The type name.
 */
function codeType(family: string): string {
  return `${upperFirst(family)}ErrorCode`
}

/**
 * The generated flat code list for a family.
 *
 * @param family The error family.
 * @returns The list name.
 */
function codeList(family: string): string {
  return `${family.toUpperCase()}_ERROR_CODES`
}

/**
 * The derived families declared in the schema.
 *
 * @param enums The parsed enums.
 * @returns The families declared in `codes`.
 */
function schemaErrorFamilies(enums: SchemaEnums): string[] {
  return enums.errorFamilies.filter((family) => family !== enums.derivedErrorFamily)
}

/**
 * Pair every unique contract assert message with its slug code, longest text first.
 *
 * @param specFiles The ARC-56 spec paths.
 * @returns The generated message-code pairs.
 */
function contractErrorsFromSpecs(specFiles: string[]): ContractErrorPair[] {
  return contractErrorMessages(specFiles).map((message) => [message, slugify(message)] as const)
}

/**
 * Find the Puya source map for one ARC-56 program.
 *
 * @param specFile The ARC-56 spec path.
 * @param specsDir The spec root; the released package keeps maps under `puya/`.
 * @param program The program name.
 * @returns The map path.
 */
function puyaMapPath(specFile: string, specsDir: string, program: string): string {
  const name = path.basename(specFile, '.arc56.json')
  const mapName = `${name}.${program}.puya.map`
  const candidates = [
    path.join(path.dirname(specFile), mapName),
    path.join(path.dirname(specsDir), 'puya', path.basename(path.dirname(specFile)), mapName),
  ]
  const found = candidates.find((candidate) => fs.existsSync(candidate))
  if (found === undefined) throw new Error(`no ${program} Puya map for ${specFile}`)
  return found
}

interface CallGraph {
  routing: Map<string, string>
  callers: Map<string, Set<string>>
}

/**
 * Sort the Puya events by program counter.
 *
 * @param map The parsed Puya map.
 * @returns The events sorted by PC.
 */
function sortedEvents(map: PuyaMap): (readonly [number, PuyaMapEvent])[] {
  return Object.entries(map.pc_events)
    .map(([pc, event]) => [Number(pc), event] as const)
    .sort(([left], [right]) => left - right)
}

/**
 * Build the method routing table and the reverse subroutine call graph.
 *
 * @param events The PC-sorted Puya events.
 * @param contract The contract name, for errors.
 * @param methods The ABI method names.
 * @returns The routing table and caller edges.
 */
function callGraph(events: readonly (readonly [number, PuyaMapEvent])[], contract: string, methods: ReadonlySet<string>): CallGraph {
  const routing = new Map<string, string>()
  const callers = new Map<string, Set<string>>()
  let current: string | undefined
  for (const [, event] of events) {
    if (event.subroutine !== undefined) {
      current = event.subroutine
      if (current.endsWith('[routing]')) {
        if (event.block === undefined || !methods.has(event.block)) {
          throw new Error(`${contract} routes ${current} to unknown method ${event.block ?? '(missing)'}`)
        }
        routing.set(current, event.block)
      }
    }
    if (current !== undefined && event.callsub !== undefined) {
      const entry = callers.get(event.callsub) ?? new Set<string>()
      entry.add(current)
      callers.set(event.callsub, entry)
    }
  }
  return { routing, callers }
}

/**
 * Find every ABI method that can reach a subroutine.
 *
 * @param subroutine The subroutine name.
 * @param graph The routing table and caller edges.
 * @returns The reaching ABI method names.
 */
function methodsReaching(subroutine: string, graph: CallGraph): Set<string> {
  const visited = new Set<string>()
  const methods = new Set<string>()
  const pending = [subroutine]
  while (pending.length > 0) {
    const next = pending.pop()
    if (next === undefined || visited.has(next)) continue
    visited.add(next)
    const method = graph.routing.get(next)
    if (method !== undefined) methods.add(method)
    pending.push(...(graph.callers.get(next) ?? []))
  }
  return methods
}

/**
 * Find the subroutine that owns a program counter.
 *
 * @param events The PC-sorted Puya events.
 * @param pc The assert program counter.
 * @returns The owning subroutine, or undefined before the first entry.
 */
function ownerOf(events: readonly (readonly [number, PuyaMapEvent])[], pc: number): string | undefined {
  let owner: string | undefined
  for (const [eventPc, event] of events) {
    if (eventPc > pc) break
    if (event.subroutine !== undefined) owner = event.subroutine
  }
  return owner
}

/**
 * Reject asserts outside the approval program; they have no ABI method.
 *
 * @param spec The ARC-56 spec.
 */
function rejectNonApprovalAsserts(spec: Arc56Spec): void {
  for (const [program, info] of Object.entries(spec.sourceInfo ?? {})) {
    if (program === 'approval') continue
    for (const entry of info?.sourceInfo ?? []) {
      if (typeof entry.errorMessage === 'string' && entry.errorMessage.length > 0) {
        throw new Error(`${spec.name} ${program} assert "${entry.errorMessage}" is not an ABI method`)
      }
    }
  }
}

/**
 * Attribute one assert message to the ABI methods that reach its program counters.
 *
 * @param entry The ARC-56 source info entry.
 * @param specName The contract name, for errors.
 * @param events The PC-sorted Puya events.
 * @param graph The routing table and caller edges.
 * @param asserts The method-to-assert map to update.
 */
function attributeAssert(
  entry: Arc56SourceInfoEntry,
  specName: string,
  events: readonly (readonly [number, PuyaMapEvent])[],
  graph: CallGraph,
  asserts: Map<string, Set<string>>,
): void {
  if (typeof entry.errorMessage !== 'string' || entry.errorMessage.length === 0) return
  if (entry.pc === undefined || entry.pc.length === 0) {
    throw new Error(`${specName} assert "${entry.errorMessage}" has no pc`)
  }
  for (const pc of entry.pc) {
    const owner = ownerOf(events, pc)
    if (owner === undefined) {
      throw new Error(`${specName} assert "${entry.errorMessage}" at pc ${String(pc)} has no subroutine`)
    }
    const methods = methodsReaching(owner, graph)
    if (methods.size === 0) {
      throw new Error(`${specName} assert "${entry.errorMessage}" at pc ${String(pc)} is not reachable from an ABI method`)
    }
    for (const method of methods) asserts.get(method)?.add(entry.errorMessage)
  }
}

/**
 * Attribute every approval assert to the ABI methods that can execute it.
 *
 * @param specFile The ARC-56 spec path.
 * @param specsDir The spec root, used to find the released package Puya maps.
 * @returns Assert messages keyed by ABI method name.
 */
function assertsByMethod(specFile: string, specsDir: string): Map<string, Set<string>> {
  const spec = readSpec(specFile)
  const events = sortedEvents(readPuyaMap(puyaMapPath(specFile, specsDir, 'approval')))
  const asserts = new Map(spec.methods.map(({ name }) => [name, new Set<string>()]))
  const graph = callGraph(events, spec.name, new Set(asserts.keys()))

  for (const entry of spec.sourceInfo?.approval?.sourceInfo ?? []) {
    attributeAssert(entry, spec.name, events, graph, asserts)
  }

  rejectNonApprovalAsserts(spec)
  return asserts
}

/**
 * Resolve one method's assert messages to sorted, unique codes.
 *
 * @param label The contract and method name, for errors.
 * @param messages The assert messages.
 * @param codeByMessage The message-to-code table.
 * @returns The sorted codes.
 */
function codesForMethod(label: string, messages: ReadonlySet<string>, codeByMessage: Map<string, string>): string[] {
  const codes = [...messages].map((message) => {
    const code = codeByMessage.get(message)
    if (code === undefined) throw new Error(`no code for ${label} assert "${message}"`)
    return code
  })
  return [...new Set(codes)].sort()
}

/**
 * Turn a hyphenated contract code into a camelCase TypeScript symbol.
 *
 * @param code The stable contract code.
 * @returns The camelCase symbol.
 */
function codeSymbol(code: string): string {
  return code
    .split('-')
    .map((part, index) => (index === 0 ? part : `${part.charAt(0).toUpperCase()}${part.slice(1)}`))
    .join('')
}

/**
 * Turn an operation name into its generated constant name.
 *
 * @param name The camelCase operation name.
 * @returns The SCREAMING_SNAKE_CASE constant.
 */
function operationConstant(name: string): string {
  return name.replaceAll(/([a-z0-9])([A-Z])/gu, '$1_$2').toUpperCase()
}

/**
 * Build the contract code symbol map from the generated codes.
 *
 * @param codes The stable contract codes.
 * @returns The codes keyed by camelCase symbol.
 */
function contractCodesFromErrors(codes: readonly string[]): Record<string, string> {
  const symbols: Record<string, string> = {}
  for (const code of codes) {
    const symbol = codeSymbol(code)
    if (symbols[symbol] !== undefined) throw new Error(`duplicate contract code symbol ${symbol}`)
    symbols[symbol] = code
  }
  return symbols
}

/**
 * Build the per-contract method error-code map from the ARC-56 specs.
 *
 * @param specFiles The ARC-56 spec paths.
 * @param specsDir The spec root, used to find the released package Puya maps.
 * @param pairs The generated message-code pairs.
 * @returns Sorted codes keyed by contract and ABI method.
 */
function errorCodesByMethod(specFiles: string[], specsDir: string, pairs: ContractErrorPair[]): Record<string, Record<string, string[]>> {
  const codeByMessage = new Map(pairs)
  const byContract: Record<string, Record<string, string[]>> = {}
  for (const specFile of specFiles) {
    const spec = readSpec(specFile)
    if (byContract[spec.name] !== undefined) throw new Error(`duplicate contract name ${spec.name}`)
    const asserts = assertsByMethod(specFile, specsDir)
    const methods: Record<string, string[]> = {}
    for (const { name } of spec.methods) {
      methods[name] = codesForMethod(`${spec.name}.${name}`, asserts.get(name) ?? new Set(), codeByMessage)
    }
    byContract[spec.name] = methods
  }
  return byContract
}

/**
 * Throw a schema validation error.
 *
 * @param message What is wrong.
 */
function schemaError(message: string): never {
  throw new Error(`sdk.schema.json: ${message}`)
}

/**
 * Narrow a JSON value to a non-array object.
 *
 * @param value The parsed value.
 * @returns True for a string-keyed object.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Parse a non-empty string array with unique values.
 *
 * @param raw The raw value.
 * @param label The schema path, for errors.
 * @returns The validated strings.
 */
function parseStringArray(raw: unknown, label: string): string[] {
  if (!Array.isArray(raw) || raw.length === 0) schemaError(`${label} must be a non-empty array`)
  const seen = new Set<string>()
  const values: string[] = []
  for (const value of raw) {
    if (typeof value !== 'string' || value.length === 0) schemaError(`${label} needs non-empty strings`)
    if (seen.has(value)) schemaError(`${label} repeats ${value}`)
    seen.add(value)
    values.push(value)
  }
  return values
}

/**
 * Parse one enum value.
 *
 * @param raw The raw value.
 * @param label The schema path, for errors.
 * @param values The allowed values.
 * @returns The validated value.
 */
function parseEnumValue(raw: unknown, label: string, values: readonly string[]): string {
  if (typeof raw !== 'string' || !values.includes(raw)) {
    schemaError(`enums.${label} must be one of ${values.join(', ')}`)
  }
  return raw
}

/**
 * Parse and validate the schema enums.
 *
 * @param raw The `enums` object.
 * @returns The validated enums.
 */
function parseEnums(raw: unknown): SchemaEnums {
  if (!isRecord(raw)) schemaError('enums must be an object')
  const eventLevels = parseStringArray(raw.eventLevels, 'enums.eventLevels')
  const eventKinds = parseStringArray(raw.eventKinds, 'enums.eventKinds')
  const operationKinds = parseStringArray(raw.operationKinds, 'enums.operationKinds')
  const errorFamilies = parseStringArray(raw.errorFamilies, 'enums.errorFamilies')
  const failureLevel = parseEnumValue(raw.failureLevel, 'failureLevel', eventLevels)
  const operationEventKind = parseEnumValue(raw.operationEventKind, 'operationEventKind', eventKinds)
  const readOperationKind = parseEnumValue(raw.readOperationKind, 'readOperationKind', operationKinds)
  const writeOperationKind = parseEnumValue(raw.writeOperationKind, 'writeOperationKind', operationKinds)
  const deploymentOperationKind = parseEnumValue(raw.deploymentOperationKind, 'deploymentOperationKind', operationKinds)
  const roleKinds = new Set([readOperationKind, writeOperationKind, deploymentOperationKind])
  if (roleKinds.size !== operationKinds.length || operationKinds.some((kind) => !roleKinds.has(kind))) {
    schemaError('enums.operationKinds must be the read, write, and deployment kinds')
  }
  const { operationRole } = raw
  if (typeof operationRole !== 'string' || operationRole.length === 0) {
    schemaError('enums.operationRole must be a non-empty string')
  }
  const derivedErrorFamily = parseEnumValue(raw.derivedErrorFamily, 'derivedErrorFamily', errorFamilies)
  return {
    eventLevels,
    failureLevel,
    eventKinds,
    operationEventKind,
    operationKinds,
    readOperationKind,
    writeOperationKind,
    deploymentOperationKind,
    operationRole,
    errorFamilies,
    derivedErrorFamily,
  }
}

/**
 * Parse and validate one code family.
 *
 * @param raw The family object.
 * @param family The family name.
 * @param symbols Every symbol seen so far.
 * @param values Every code value seen so far.
 * @returns The symbol-to-value map.
 */
function parseCodeFamily(raw: unknown, family: string, symbols: Set<string>, values: Set<string>): Record<string, string> {
  if (!isRecord(raw)) schemaError(`codes.${family} must be an object`)
  const codes: Record<string, string> = {}
  for (const [symbol, value] of Object.entries(raw)) {
    if (typeof value !== 'string' || value.length === 0) schemaError(`code ${family}.${symbol} needs a string value`)
    if (symbols.has(symbol)) schemaError(`duplicate code symbol ${symbol}`)
    if (values.has(value)) schemaError(`duplicate code value ${value}`)
    symbols.add(symbol)
    values.add(value)
    codes[symbol] = value
  }
  return codes
}

/**
 * Parse and validate the SDK-owned code families.
 *
 * @param raw The `codes` object.
 * @param families The schema-declared code families.
 * @returns Codes keyed by family, symbol, and value.
 */
function parseCodes(raw: unknown, families: readonly string[]): Record<string, Record<string, string>> {
  if (!isRecord(raw)) schemaError('codes must be an object')
  for (const family of Object.keys(raw)) {
    if (!families.includes(family)) schemaError(`unknown code family ${family}`)
  }
  const symbols = new Set<string>()
  const values = new Set<string>()
  const codes: Record<string, Record<string, string>> = {}
  for (const family of families) codes[family] = parseCodeFamily(raw[family], family, symbols, values)
  return codes
}

/**
 * Parse one universal family's symbols.
 *
 * @param scope The scope name.
 * @param family The error family.
 * @param rawSymbols The referenced symbols.
 * @param codes The parsed SDK codes.
 * @returns The validated symbols.
 */
function parseUniversalSymbols(
  scope: 'operation' | 'write',
  family: string,
  rawSymbols: unknown,
  codes: Record<string, Record<string, string>>,
): string[] {
  const familyCodes = codes[family]
  if (familyCodes === undefined) schemaError(`universal.${scope}.${family} references an unknown code family`)
  if (rawSymbols === 'all') return Object.keys(familyCodes)
  if (!Array.isArray(rawSymbols) || rawSymbols.length === 0) {
    schemaError(`universal.${scope}.${family} must be a non-empty array or "all"`)
  }
  const seen = new Set<string>()
  const symbols: string[] = []
  for (const symbol of rawSymbols) {
    if (typeof symbol !== 'string') schemaError(`universal.${scope}.${family} needs code symbols`)
    if (!(symbol in familyCodes)) schemaError(`universal.${scope}.${family} references unknown code ${symbol}`)
    if (seen.has(symbol)) schemaError(`universal.${scope}.${family} repeats code ${symbol}`)
    seen.add(symbol)
    symbols.push(symbol)
  }
  return symbols
}

/**
 * Parse and validate one universal scope.
 *
 * @param scope The scope name.
 * @param raw The scope object.
 * @param codes The parsed SDK codes.
 * @param families The schema-declared code families.
 * @returns The family-to-symbols map.
 */
function parseUniversalScope(
  scope: 'operation' | 'write',
  raw: unknown,
  codes: Record<string, Record<string, string>>,
  families: readonly string[],
): Record<string, readonly string[]> {
  if (!isRecord(raw)) schemaError(`universal.${scope} must be an object`)
  const universal: Record<string, readonly string[]> = {}
  for (const [family, rawSymbols] of Object.entries(raw)) {
    if (!families.includes(family)) schemaError(`universal.${scope} has unknown family ${family}`)
    universal[family] = parseUniversalSymbols(scope, family, rawSymbols, codes)
  }
  return universal
}

/**
 * Parse and validate the universal error families.
 *
 * @param raw The `universal` object.
 * @param codes The parsed SDK codes.
 * @param families The schema-declared code families.
 * @returns Universal families for operations and writes.
 */
function parseUniversal(
  raw: unknown,
  codes: Record<string, Record<string, string>>,
  families: readonly string[],
): MetadataSchema['universal'] {
  if (!isRecord(raw)) schemaError('universal must be an object')
  return {
    operation: parseUniversalScope('operation', raw.operation, codes, families),
    write: parseUniversalScope('write', raw.write, codes, families),
  }
}

/**
 * Parse and validate every event in the catalog.
 *
 * @param raw The `events` object.
 * @param enums The parsed enums.
 * @returns Events keyed by symbol.
 */
function parseEvents(raw: unknown, enums: SchemaEnums): Record<string, SchemaEvent> {
  if (!isRecord(raw)) schemaError('events must be an object')
  const events: Record<string, SchemaEvent> = {}
  const names = new Set<string>()
  const levels = new Set(enums.eventLevels)
  const kinds = new Set(enums.eventKinds)
  for (const [key, value] of Object.entries(raw)) {
    if (!isRecord(value)) schemaError(`event ${key} must be an object`)
    const { name, level, kind } = value
    if (typeof name !== 'string' || name.length === 0) schemaError(`event ${key} needs a name`)
    if (typeof level !== 'string' || !levels.has(level)) schemaError(`event ${key} has unknown level ${String(level)}`)
    if (typeof kind !== 'string' || !kinds.has(kind)) schemaError(`event ${key} has unknown kind ${String(kind)}`)
    if (names.has(name)) schemaError(`duplicate event name ${name}`)
    names.add(name)
    events[key] = { name, level, kind }
  }
  return events
}

/**
 * Parse one operation event reference.
 *
 * @param operation The operation name.
 * @param slot The event slot.
 * @param value The referenced event symbol.
 * @param events The parsed catalog.
 * @param failure Whether the slot is the failure event.
 * @param enums The parsed enums.
 * @returns The event symbol.
 */
function eventRef(
  operation: string,
  slot: string,
  value: unknown,
  events: Record<string, SchemaEvent>,
  failure: boolean,
  enums: SchemaEnums,
): string {
  if (typeof value !== 'string') schemaError(`operation ${operation}.events.${slot} needs an event key`)
  const event = events[value]
  if (event === undefined) schemaError(`operation ${operation}.events.${slot} references unknown event ${value}`)
  if (event.kind !== enums.operationEventKind) {
    schemaError(`operation ${operation}.events.${slot} must reference a ${enums.operationEventKind} event`)
  }
  if (failure ? event.level !== enums.failureLevel : event.level === enums.failureLevel) {
    schemaError(`operation ${operation}.events.${slot} has the wrong event level`)
  }
  return value
}

/**
 * Parse the events one operation logs.
 *
 * @param operation The operation name.
 * @param raw The `events` object.
 * @param events The parsed catalog.
 * @param enums The parsed enums.
 * @returns The operation event slots.
 */
function parseOperationEvents(
  operation: string,
  raw: unknown,
  events: Record<string, SchemaEvent>,
  enums: SchemaEnums,
): SchemaOperationEvents {
  if (!isRecord(raw)) schemaError(`operation ${operation}.events must be an object`)
  for (const slot of Object.keys(raw)) {
    if (!['request', 'success', 'failure', 'skip', 'retry'].includes(slot)) {
      schemaError(`operation ${operation}.events has unknown slot ${slot}`)
    }
  }
  const success = eventRef(operation, 'success', raw.success, events, false, enums)
  const failure = eventRef(operation, 'failure', raw.failure, events, true, enums)
  const request = raw.request === undefined ? undefined : eventRef(operation, 'request', raw.request, events, false, enums)
  const retry = raw.retry === undefined ? undefined : eventRef(operation, 'retry', raw.retry, events, false, enums)
  let skip: { event: string; reason: boolean } | undefined
  if (raw.skip !== undefined) {
    if (!isRecord(raw.skip)) schemaError(`operation ${operation}.events.skip must be an object`)
    if (typeof raw.skip.reason !== 'boolean') schemaError(`operation ${operation}.events.skip.reason must be a boolean`)
    skip = { event: eventRef(operation, 'skip.event', raw.skip.event, events, false, enums), reason: raw.skip.reason }
  }
  return {
    ...(request === undefined ? {} : { request }),
    success,
    failure,
    ...(skip === undefined ? {} : { skip }),
    ...(retry === undefined ? {} : { retry }),
  }
}

/**
 * Parse and validate the contract method references of one operation.
 *
 * @param operation The operation name.
 * @param raw The `contract` array.
 * @param byMethod The generated contract method error map.
 * @returns The validated contract and method pairs.
 */
function parseContractRefs(
  operation: string,
  raw: unknown,
  byMethod: Record<string, Record<string, readonly string[]>>,
): (readonly [string, string])[] {
  if (!Array.isArray(raw)) schemaError(`operation ${operation}.contract must be an array`)
  const refs: (readonly [string, string])[] = []
  for (const ref of raw) {
    if (!Array.isArray(ref) || ref.length !== 2) {
      schemaError(`operation ${operation}.contract needs [contract, method] pairs`)
    }
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- Array.isArray narrows to any[], and the length check precedes the type guards.
    const [contract, method]: unknown[] = ref
    if (typeof contract !== 'string' || typeof method !== 'string') {
      schemaError(`operation ${operation}.contract needs [contract, method] pairs`)
    }
    const methods = byMethod[contract]
    if (methods === undefined) schemaError(`operation ${operation} references unknown contract ${contract}`)
    if (!(method in methods)) schemaError(`operation ${operation} references unknown method ${contract}.${method}`)
    refs.push([contract, method])
  }
  return refs
}

/**
 * Parse one operation error family.
 *
 * @param operation The operation name.
 * @param family The error family.
 * @param rawSymbols The referenced symbols.
 * @param kind The operation kind.
 * @param codes The parsed SDK codes.
 * @param universal The universal families.
 * @param enums The parsed enums.
 * @returns The declared symbols.
 */
function parseOperationErrorFamily(
  operation: string,
  family: string,
  rawSymbols: unknown,
  kind: string,
  codes: Record<string, Record<string, string>>,
  universal: MetadataSchema['universal'],
  enums: SchemaEnums,
): readonly string[] {
  const familyCodes = codes[family]
  if (familyCodes === undefined) schemaError(`operation ${operation}.errors.${family} references an unknown code family`)
  if (!Array.isArray(rawSymbols)) schemaError(`operation ${operation}.errors.${family} must be an array`)
  const seen = new Set<string>()
  const symbols: string[] = []
  for (const symbol of rawSymbols) {
    if (typeof symbol !== 'string') schemaError(`operation ${operation}.errors.${family} needs code symbols`)
    if (!(symbol in familyCodes)) {
      schemaError(`operation ${operation}.errors.${family} references unknown code ${symbol}`)
    }
    if (seen.has(symbol)) schemaError(`operation ${operation}.errors.${family} repeats code ${symbol}`)
    if ((universal.operation[family] ?? []).includes(symbol)) {
      schemaError(`operation ${operation} repeats universal code ${family}.${symbol}`)
    }
    if (kind === enums.writeOperationKind && (universal.write[family] ?? []).includes(symbol)) {
      schemaError(`operation ${operation} repeats universal write code ${family}.${symbol}`)
    }
    seen.add(symbol)
    symbols.push(symbol)
  }
  return symbols
}

/**
 * Parse the operation-specific error families.
 *
 * @param operation The operation name.
 * @param raw The optional `errors` object.
 * @param kind The operation kind.
 * @param codes The parsed SDK codes.
 * @param universal The universal families.
 * @param enums The parsed enums.
 * @returns The declared codes by family.
 */
function parseOperationErrors(
  operation: string,
  raw: unknown,
  kind: string,
  codes: Record<string, Record<string, string>>,
  universal: MetadataSchema['universal'],
  enums: SchemaEnums,
): Record<string, readonly string[]> {
  const errors: Record<string, readonly string[]> = {}
  if (raw === undefined) return errors
  if (!isRecord(raw)) schemaError(`operation ${operation}.errors must be an object`)
  const families = schemaErrorFamilies(enums)
  for (const [family, rawSymbols] of Object.entries(raw)) {
    if (family === enums.derivedErrorFamily) schemaError(`operation ${operation}.errors.${family} derives from contract refs`)
    if (!families.includes(family)) schemaError(`operation ${operation}.errors has unknown family ${family}`)
    const symbols = parseOperationErrorFamily(operation, family, rawSymbols, kind, codes, universal, enums)
    if (symbols.length > 0) errors[family] = symbols
  }
  return errors
}

/**
 * Parse every operation and enforce the event and contract rules.
 *
 * @param raw The `operations` object.
 * @param events The parsed catalog.
 * @param codes The parsed SDK codes.
 * @param universal The universal families.
 * @param byMethod The generated contract method error map.
 * @param enums The parsed enums.
 * @returns Operations keyed by name.
 */
function parseOperations(
  raw: unknown,
  events: Record<string, SchemaEvent>,
  codes: Record<string, Record<string, string>>,
  universal: MetadataSchema['universal'],
  byMethod: Record<string, Record<string, readonly string[]>>,
  enums: SchemaEnums,
): Record<string, SchemaOperation> {
  if (!isRecord(raw)) schemaError('operations must be an object')
  const operations: Record<string, SchemaOperation> = {}
  const kinds = new Set(enums.operationKinds)
  for (const [name, value] of Object.entries(raw)) {
    if (!isRecord(value)) schemaError(`operation ${name} must be an object`)
    const { kind } = value
    if (typeof kind !== 'string' || !kinds.has(kind)) {
      schemaError(`operation ${name} has unknown kind ${String(kind)}`)
    }
    const operationEvents = parseOperationEvents(name, value.events, events, enums)
    if (kind === enums.writeOperationKind && operationEvents.request === undefined) {
      schemaError(`${kind} operation ${name} needs a request event`)
    }
    if (kind !== enums.writeOperationKind && operationEvents.request !== undefined) {
      schemaError(`${kind} operation ${name} cannot have a request event`)
    }
    if (kind !== enums.writeOperationKind && operationEvents.retry !== undefined) {
      schemaError(`${kind} operation ${name} cannot have a retry event`)
    }
    operations[name] = {
      kind,
      events: operationEvents,
      errors: parseOperationErrors(name, value.errors, kind, codes, universal, enums),
      contract: parseContractRefs(name, value.contract, byMethod),
    }
  }
  return operations
}

/**
 * Reject a lifecycle event that no operation logs and an event shared by two phases.
 *
 * @param events The parsed catalog.
 * @param operations The parsed operations.
 * @param enums The parsed enums.
 */
function validateEventUsage(events: Record<string, SchemaEvent>, operations: Record<string, SchemaOperation>, enums: SchemaEnums): void {
  const referenced = new Set<string>()
  for (const operation of Object.values(operations)) {
    const keys = [
      operation.events.request,
      operation.events.success,
      operation.events.failure,
      operation.events.retry,
      operation.events.skip?.event,
    ]
    for (const key of keys) {
      if (key === undefined) continue
      if (referenced.has(key)) schemaError(`event ${key} is logged by more than one operation phase`)
      referenced.add(key)
    }
  }
  for (const [key, event] of Object.entries(events)) {
    if (event.kind === enums.operationEventKind && !referenced.has(key)) {
      schemaError(`${enums.operationEventKind} event ${key} is not referenced by an operation`)
    }
  }
}

/**
 * Add a universal or operation error family to the used-code set.
 *
 * @param used The used-code set.
 * @param families The family-to-symbols map.
 */
function addUsedCodes(used: Set<string>, families: Record<string, readonly string[]>): void {
  for (const [family, symbols] of Object.entries(families)) {
    for (const symbol of symbols) used.add(`${family}.${symbol}`)
  }
}

/**
 * Reject a code that no operation or universal family declares.
 *
 * @param codes The parsed SDK codes.
 * @param universal The universal families.
 * @param operations The parsed operations.
 */
function validateCodeUsage(
  codes: Record<string, Record<string, string>>,
  universal: MetadataSchema['universal'],
  operations: Record<string, SchemaOperation>,
): void {
  const used = new Set<string>()
  addUsedCodes(used, universal.operation)
  addUsedCodes(used, universal.write)
  for (const operation of Object.values(operations)) addUsedCodes(used, operation.errors ?? {})
  for (const [family, familyCodes] of Object.entries(codes)) {
    for (const symbol of Object.keys(familyCodes)) {
      if (!used.has(`${family}.${symbol}`)) schemaError(`code ${family}.${symbol} is not declared by any operation`)
    }
  }
}

/**
 * Read the production TypeScript source under one directory.
 *
 * @param directory The source directory.
 * @returns The concatenated source.
 */
function sourceText(directory: string): string {
  let text = ''
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'generated' || entry.name === 'test') continue
      text += sourceText(full)
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') && entry.name !== 'test-fixtures.ts') {
      text += fs.readFileSync(full, 'utf8')
    }
  }
  return text
}

/**
 * Reject a detail or span event that no production call site emits.
 *
 * @param events The parsed catalog.
 * @param enums The parsed enums.
 */
function validateDetailEventUsage(events: Record<string, SchemaEvent>, enums: SchemaEnums): void {
  const productionSource = sourceText(path.join(sdkDir, 'src'))
  for (const [key, event] of Object.entries(events)) {
    if (event.kind !== enums.operationEventKind && !new RegExp(`EVENTS\\.${key}\\b`, 'u').test(productionSource)) {
      schemaError(`event ${key} is not emitted by the SDK`)
    }
  }
}

/**
 * Read and validate the SDK metadata schema.
 *
 * @param file The schema path.
 * @param byMethod The generated contract method error map.
 * @returns The validated schema.
 */
function readMetadataSchema(file: string, byMethod: Record<string, Record<string, readonly string[]>>): MetadataSchema {
  const raw: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (!isRecord(raw)) schemaError('root must be an object')
  const enums = parseEnums(raw.enums)
  const schemaFamilies = schemaErrorFamilies(enums)
  const events = parseEvents(raw.events, enums)
  const codes = parseCodes(raw.codes, schemaFamilies)
  const universal = parseUniversal(raw.universal, codes, schemaFamilies)
  const operations = parseOperations(raw.operations, events, codes, universal, byMethod, enums)
  validateEventUsage(events, operations, enums)
  validateDetailEventUsage(events, enums)
  validateCodeUsage(codes, universal, operations)
  return { enums, events, codes, universal, operations }
}

/**
 * Render one code map.
 *
 * @param constant The exported constant name.
 * @param description The constant doc.
 * @param codes The symbol-to-value map.
 * @returns The generated lines.
 */
function renderCodeMap(constant: string, description: string, codes: Record<string, string>): string[] {
  const lines = [`/** ${description} */`, `export const ${constant} = {`]
  for (const [symbol, value] of Object.entries(codes)) lines.push(`  ${symbol}: ${JSON.stringify(value)},`)
  lines.push('} as const', '')
  return lines
}

/**
 * Render the SDK code maps, types, and flat lists.
 *
 * @param schema The validated schema.
 * @returns The generated lines.
 */
function renderCodes(schema: MetadataSchema): string[] {
  const families = schemaErrorFamilies(schema.enums)
  const derived = schema.enums.derivedErrorFamily
  const lines: string[] = []
  for (const family of families) {
    const codes = schema.codes[family]
    if (codes === undefined) schemaError(`codes.${family} is missing`)
    lines.push(...renderCodeMap(codeConstant(family), `Stable ${family} error code.`, codes))
  }
  lines.push('/** SDK-owned code symbols. */', 'export const SDK_CODES = {')
  for (const family of families) lines.push(`  ...${codeConstant(family)},`)
  lines.push('} as const', '')
  lines.push('/** Every code symbol, including the generated contract codes. */')
  lines.push('export const CODES = { ...SDK_CODES, ...CONTRACT_CODES } as const', '')
  for (const family of families) {
    lines.push(
      `/** Stable ${family} error code. */`,
      `export type ${codeType(family)} = (typeof ${codeConstant(family)})[keyof typeof ${codeConstant(family)}]`,
      '',
    )
  }
  lines.push(
    '/** Every client-side error family. */',
    `export type SdkCodeFamily = ${families.map((family) => `'${family}'`).join(' | ')}`,
    '',
    '/** The error family derived from contract method references. */',
    `export type DerivedErrorFamily = '${derived}'`,
    '',
  )
  lines.push('/** Every code a public `SdkError` can carry. */', 'export type SdkErrorCode =', `  | ${codeType(derived)}`)
  for (const family of families) lines.push(`  | ${codeType(family)}`)
  lines.push('')
  for (const family of families) {
    lines.push(
      `/** Every ${family} code. */`,
      `export const ${codeList(family)}: readonly ${codeType(family)}[] = Object.values(${codeConstant(family)})`,
      '',
    )
  }
  lines.push('/** Every public code, sorted. */', 'export const SDK_ERROR_CODES: readonly SdkErrorCode[] = [')
  lines.push(`  ...${codeList(derived)},`)
  for (const family of families) lines.push(`  ...${codeList(family)},`)
  lines.push('].sort()', '')
  return lines
}

/**
 * Render a universal error family object.
 *
 * @param constant The exported constant name.
 * @param description The constant doc.
 * @param families The family-to-symbols map.
 * @param schemaFamilies The schema-declared code families.
 * @returns The generated lines.
 */
function renderUniversal(
  constant: string,
  description: string,
  families: Record<string, readonly string[]>,
  schemaFamilies: readonly string[],
): string[] {
  const lines = [`/** ${description} */`, `export const ${constant} = {`]
  for (const family of schemaFamilies) {
    const symbols = families[family]
    if (symbols === undefined) continue
    lines.push(`  ${family}: [${symbols.map((symbol) => `CODES.${symbol}`).join(', ')}],`)
  }
  lines.push('} as const satisfies OperationErrors', '')
  return lines
}

/**
 * Render a flat universal code list.
 *
 * @param constant The exported constant name.
 * @param description The constant doc.
 * @param errorConstant The universal family constant.
 * @param families The family-to-symbols map.
 * @param schemaFamilies The schema-declared code families.
 * @returns The generated lines.
 */
function renderUniversalList(
  constant: string,
  description: string,
  errorConstant: string,
  families: Record<string, readonly string[]>,
  schemaFamilies: readonly string[],
): string[] {
  const lines = [`/** ${description} */`, `export const ${constant}: readonly SdkErrorCode[] = [`]
  for (const family of schemaFamilies) {
    if (families[family] !== undefined) lines.push(`  ...${errorConstant}.${family},`)
  }
  lines.push(']', '')
  return lines
}

/**
 * Render one operation entry.
 *
 * @param name The operation name.
 * @param operation The operation definition.
 * @param enums The parsed enums.
 * @returns The generated lines.
 */
function renderOperation(name: string, operation: SchemaOperation, enums: SchemaEnums): string[] {
  const constant = operationConstant(name)
  const lines = [
    `/** Operation ${name}. */`,
    `export const ${constant} = {`,
    `  name: ${JSON.stringify(name)},`,
    `  kind: ${JSON.stringify(operation.kind)},`,
    '  events: {',
  ]
  if (operation.events.request !== undefined) lines.push(`    request: EVENTS.${operation.events.request},`)
  lines.push(`    success: EVENTS.${operation.events.success},`, `    failure: EVENTS.${operation.events.failure},`)
  if (operation.events.skip !== undefined) {
    lines.push(`    skip: { event: EVENTS.${operation.events.skip.event}, reason: ${String(operation.events.skip.reason)} },`)
  }
  if (operation.events.retry !== undefined) lines.push(`    retry: EVENTS.${operation.events.retry},`)
  lines.push('  },')
  const errors: string[] = []
  for (const family of schemaErrorFamilies(enums)) {
    const symbols = operation.errors?.[family]
    if (symbols === undefined || symbols.length === 0) continue
    errors.push(`    ${family}: [${symbols.map((symbol) => `CODES.${symbol}`).join(', ')}],`)
  }
  const refs = operation.contract.map(([contract, method]) => `[${JSON.stringify(contract)}, ${JSON.stringify(method)}]`)
  if (refs.length > 0) errors.push(`    ${enums.derivedErrorFamily}: contractErrorsForMethods([${refs.join(', ')}]),`)
  if (errors.length === 0) lines.push('  errors: {},')
  else lines.push('  errors: {', ...errors, '  },')
  lines.push(`  contract: [${refs.join(', ')}],`)
  lines.push('} as const satisfies OperationEvent', '')
  return lines
}

/**
 * Reject SDK code symbols or values that collide with generated contract codes.
 *
 * @param schema The validated schema.
 * @param generatedContractCodes The generated contract code symbol map.
 */
function validateGeneratedCodes(schema: MetadataSchema, generatedContractCodes: Record<string, string>): void {
  const contractValues = new Set(Object.values(generatedContractCodes))
  for (const family of schemaErrorFamilies(schema.enums)) {
    const familyCodes = schema.codes[family]
    if (familyCodes === undefined) schemaError(`codes.${family} is missing`)
    for (const [symbol, value] of Object.entries(familyCodes)) {
      if (generatedContractCodes[symbol] !== undefined) schemaError(`code symbol ${symbol} collides with a contract code symbol`)
      if (contractValues.has(value)) schemaError(`code value ${value} collides with a contract code value`)
    }
  }
}

/**
 * Reject operation names that would generate the same constant.
 *
 * @param schema The validated schema.
 */
function validateOperationConstants(schema: MetadataSchema): void {
  const nameByConstant = new Map<string, string>()
  for (const name of Object.keys(schema.operations)) {
    const constant = operationConstant(name)
    const existingName = nameByConstant.get(constant)
    if (existingName !== undefined) schemaError(`operations ${existingName} and ${name} share constant ${constant}`)
    nameByConstant.set(constant, name)
  }
}

/**
 * Render the generated metadata module.
 *
 * @param schema The validated schema.
 * @param generatedContractCodes The generated contract code symbol map.
 * @returns The TypeScript source.
 */
function renderMetadata(schema: MetadataSchema, generatedContractCodes: Record<string, string>): string {
  validateGeneratedCodes(schema, generatedContractCodes)
  validateOperationConstants(schema)
  const { enums } = schema
  const families = schemaErrorFamilies(enums)
  const fixedLevels = enums.eventLevels.filter((level) => level !== enums.failureLevel)
  const quote = (value: string): string => `'${value}'`
  const lines: string[] = [
    '// Generated by scripts/codegen.ts from sdk.schema.json. Do not edit.',
    '',
    "import type { ContractErrorCode } from './contract-errors.js'",
    "import { CONTRACT_CODES, CONTRACT_ERROR_CODES, CONTRACT_ERROR_CODES_BY_METHOD } from './contract-errors.js'",
    '',
    '/** One level per event; failure events derive warn or error from SdkError.type. */',
    `export type FixedEventLevel = ${fixedLevels.map(quote).join(' | ')}`,
    '',
    '/** Event level, including failure events whose level depends on the classified error. */',
    `export type EventLevel = FixedEventLevel | ${quote(enums.failureLevel)}`,
    '',
    '/** Whether an event is an operation phase, a detail line, or a span boundary. */',
    `export type EventKind = ${enums.eventKinds.map(quote).join(' | ')}`,
    '',
    '/** One SDK log event: frozen name, level, and kind. */',
    'export interface EventSpec<Name extends string = string, Level extends EventLevel = EventLevel> {',
    '  readonly name: Name',
    '  readonly level: Level',
    '  readonly kind: EventKind',
    '}',
    '',
    '/** Every event the SDK emits. */',
    'export const EVENTS = {',
  ]
  for (const [key, event] of Object.entries(schema.events)) {
    lines.push(
      `  ${JSON.stringify(key)}: { name: ${JSON.stringify(event.name)}, level: ${JSON.stringify(event.level)}, kind: ${JSON.stringify(event.kind)} },`,
    )
  }
  lines.push(
    '} as const satisfies Record<string, EventSpec>',
    '',
    '/** Every stable event name. */',
    "export type SdkEventName = (typeof EVENTS)[keyof typeof EVENTS]['name']",
    '',
    '/** An event with a fixed level; failure events use `logFailure` and are excluded. */',
    'export type FixedEventSpec<Name extends SdkEventName = SdkEventName> = EventSpec<Name, FixedEventLevel>',
    '',
    '/** A failure event whose level comes from the classified error. */',
    `export type FailureEventSpec = EventSpec<SdkEventName, ${quote(enums.failureLevel)}>`,
    '',
    '/** Contract names in the generated per-method error map. */',
    'export type ContractName = keyof typeof CONTRACT_ERROR_CODES_BY_METHOD',
    '',
    '/** ABI method names for one contract. */',
    'export type ContractMethod<C extends ContractName> = keyof (typeof CONTRACT_ERROR_CODES_BY_METHOD)[C]',
    '',
    '/** One contract and ABI method pair. */',
    'export type ContractMethodRef = { [C in ContractName]: readonly [C, ContractMethod<C>] }[ContractName]',
    '',
  )
  lines.push(...renderCodes(schema))
  lines.push(
    '/** Which logging surface an operation belongs to. */',
    `export type OperationKind = ${enums.operationKinds.map(quote).join(' | ')}`,
    '',
    '/** Operation-specific error codes by family; universal families are added by `operationErrorCodes`. */',
    'export interface OperationErrors {',
    ...enums.errorFamilies.map((family) => `  ${family}?: readonly ${codeType(family)}[]`),
    '}',
    '',
    '/** Canonical family order for collection, docs, and tests. */',
    `export const OPERATION_ERROR_FAMILIES = ${JSON.stringify(enums.errorFamilies)} as const satisfies readonly (keyof OperationErrors)[]`,
    '',
    '/** The events one public operation can log; the operation key is the exported function name. */',
    'export interface OperationEvents {',
    '  /** Event logged before a send. */',
    '  request?: FixedEventSpec',
    '  /** Event logged when the operation succeeds. */',
    '  success: FixedEventSpec',
    '  /** Event logged when the operation fails. */',
    '  failure: FailureEventSpec',
    '  /** Event logged when the operation performs no work; `reason` says whether its context carries the reason. */',
    '  skip?: { event: FixedEventSpec; reason: boolean }',
    '  /** Event logged when a proof-carrying write rebuilds its proof after a concurrent write. */',
    '  retry?: FixedEventSpec',
    '}',
    '',
    '/** One public operation and the events and errors it owns. */',
    'export interface OperationEvent {',
    '  readonly name: string',
    '  readonly kind: OperationKind',
    '  readonly events: OperationEvents',
    '  readonly errors: OperationErrors',
    '  readonly contract: readonly ContractMethodRef[]',
    '}',
    '',
    '/** The generated codes for one ABI method. */',
    'const CODES_BY_METHOD: Record<string, Record<string, readonly ContractErrorCode[]>> = CONTRACT_ERROR_CODES_BY_METHOD',
    '',
    'function codesFor(contract: string, method: string): readonly ContractErrorCode[] {',
    '  return CODES_BY_METHOD[contract]?.[method] ?? []',
    '}',
    '',
    'export function contractErrorsFor<C extends ContractName>(contract: C, method: ContractMethod<C>): readonly ContractErrorCode[] {',
    '  return codesFor(contract, String(method))',
    '}',
    '',
    '/** The union of the generated codes for several ABI methods, without duplicates. */',
    'export function contractErrorsForMethods(refs: readonly ContractMethodRef[]): readonly ContractErrorCode[] {',
    '  return [...new Set(refs.flatMap(([contract, method]) => codesFor(contract, method)))].sort()',
    '}',
    '',
  )
  lines.push(
    ...renderUniversal(
      'UNIVERSAL_OPERATION_ERRORS',
      'Codes every operation can produce, declared once.',
      schema.universal.operation,
      families,
    ),
    ...renderUniversal(
      'WRITE_OPERATION_ERRORS',
      'Codes every write operation can produce, declared once.',
      schema.universal.write,
      families,
    ),
    ...renderUniversalList(
      'UNIVERSAL_OPERATION_ERROR_CODES',
      'Flat universal codes, in family order.',
      'UNIVERSAL_OPERATION_ERRORS',
      schema.universal.operation,
      families,
    ),
    ...renderUniversalList(
      'WRITE_OPERATION_ERROR_CODES',
      'Flat write-only codes, in family order.',
      'WRITE_OPERATION_ERRORS',
      schema.universal.write,
      families,
    ),
  )
  for (const [name, operation] of Object.entries(schema.operations)) {
    lines.push(...renderOperation(name, operation, enums))
  }
  lines.push('/** Every public operation and the events it logs. */', 'export const OPERATIONS = {')
  for (const name of Object.keys(schema.operations)) lines.push(`  ${JSON.stringify(name)}: ${operationConstant(name)},`)
  lines.push('} as const', '')
  lines.push(
    '/** Every public SDK operation. */',
    'export type SdkOperation = keyof typeof OPERATIONS',
    '',
    'type DeclaredValidationCode<O extends SdkOperation> = (typeof OPERATIONS)[O] extends {',
    '  errors: { validation: readonly (infer C)[] }',
    '}',
    '  ? Extract<C, ValidationErrorCode>',
    '  : never',
    '',
    'type UniversalValidationCode = (typeof UNIVERSAL_OPERATION_ERRORS) extends { validation: readonly (infer C)[] } ? C : never',
    '',
    '/** Validation codes an operation declares, including the universal one. */',
    'export type OperationValidationCode<O extends SdkOperation> = O extends SdkOperation',
    '  ? UniversalValidationCode | DeclaredValidationCode<O>',
    '  : never',
    '',
    '/** SDK write operation that sends a transaction. */',
    'export type SdkWriteOperation = {',
    `  [N in SdkOperation]: (typeof OPERATIONS)[N]['kind'] extends '${enums.writeOperationKind}' ? N : never`,
    '}[SdkOperation]',
    '',
    '/** SDK read operation that returns chain or campaign data. */',
    'export type SdkReadOperation = {',
    `  [N in SdkOperation]: (typeof OPERATIONS)[N]['kind'] extends '${enums.readOperationKind}' ? N : never`,
    '}[SdkOperation]',
    '',
    '/** SDK deployment check that reads the Registry program hash without sending a transaction. */',
    'export type SdkDeploymentOperation = {',
    `  [N in SdkOperation]: (typeof OPERATIONS)[N]['kind'] extends '${enums.deploymentOperationKind}' ? N : never`,
    '}[SdkOperation]',
    '',
    '/** One operation definition. */',
    'export type SdkOperationEntry = (typeof OPERATIONS)[SdkOperation]',
    '',
    '/** A write operation definition. */',
    `export type SdkWriteEntry = Extract<SdkOperationEntry, { kind: '${enums.writeOperationKind}' }>`,
    '',
    '/** A read operation definition. */',
    `export type SdkReadEntry = Extract<SdkOperationEntry, { kind: '${enums.readOperationKind}' }>`,
    '',
    '/** A deployment operation definition. */',
    `export type SdkDeploymentEntry = Extract<SdkOperationEntry, { kind: '${enums.deploymentOperationKind}' }>`,
    '',
    '/** A write that logs a request event. */',
    'export type SdkRequestEntry = Extract<SdkWriteEntry, { events: { request: FixedEventSpec } }>',
    '',
    '/** A write that logs a skip event. */',
    'export type SdkSkipEntry = Extract<SdkWriteEntry, { events: { skip: { event: FixedEventSpec; reason: boolean } } }>',
    '',
    '/** A write that logs a proof-retry event. */',
    'export type SdkRetryEntry = Extract<SdkWriteEntry, { events: { retry: FixedEventSpec } }>',
    '',
    '/** Every operation classified as a public operation role. */',
    'export const OPERATION_ROLES = {',
  )
  for (const name of Object.keys(schema.operations)) lines.push(`  ${JSON.stringify(name)}: '${enums.operationRole}',`)
  lines.push('} as const', '')
  return `${lines.join('\n')}\n`
}

const metadataSchema = readMetadataSchema(path.join(sdkDir, 'sdk.schema.json'), contractErrorCodesByMethod)
const metadataSource = renderMetadata(metadataSchema, contractCodes)

fs.rmSync(generatedDir, { recursive: true, force: true })
fs.mkdirSync(generatedDir, { recursive: true })
for (const spec of specs) {
  const name = path.basename(spec, '.arc56.json')
  const output = path.join(generatedDir, `${name}Client.ts`)
  execFileSync(generatorBin, ['generate', '--application', spec, '--output', output], { stdio: 'inherit' })
  // `exclude` doesn't remove imported files from the program, so the generated client opts out per file.
  fs.writeFileSync(output, `// @ts-nocheck\n${fs.readFileSync(output, 'utf8')}`)
  console.log(`generated ${path.relative(sdkDir, output)} from ${path.relative(contracts.specsDir, spec)}`)
}
fs.writeFileSync(
  path.join(generatedDir, 'contract-errors.ts'),
  [
    '// Generated by scripts/codegen.ts from the ARC-56 sourceInfo maps.',
    '',
    '/** Contract assert text and its stable code, longest text first. */',
    `export const CONTRACT_ERRORS = ${JSON.stringify(contractErrors, null, 2)} as const`,
    '',
    '/** Stable code for a generated contract assert. */',
    'export type ContractErrorCode = (typeof CONTRACT_ERRORS)[number][1]',
    '',
    '/** Every stable contract code, sorted and deduplicated. */',
    'export const CONTRACT_ERROR_CODES: readonly ContractErrorCode[] = [...new Set(CONTRACT_ERRORS.map(([, code]) => code))].sort()',
    '',
    '/** Contract code symbols for direct references. */',
    `export const CONTRACT_CODES = ${JSON.stringify(contractCodes, null, 2)} as const satisfies Record<string, ContractErrorCode>`,
    '',
    '/** Contract and ABI method to the codes its execution can raise. */',
    `export const CONTRACT_ERROR_CODES_BY_METHOD = ${JSON.stringify(contractErrorCodesByMethod, null, 2)} as const satisfies Record<string, Record<string, readonly ContractErrorCode[]>>`,
    '',
  ].join('\n'),
)
fs.writeFileSync(path.join(generatedDir, 'metadata.ts'), metadataSource)
console.log(`generated ${path.relative(sdkDir, path.join(generatedDir, 'metadata.ts'))} from sdk.schema.json`)
const operationConstants = [
  '// Generated by scripts/codegen.ts from sdk.schema.json. Do not edit.',
  '',
  'export {',
  ...Object.keys(metadataSchema.operations).map((name) => `  ${operationConstant(name)},`),
  "} from './metadata.js'",
  '',
].join('\n')
fs.writeFileSync(path.join(generatedDir, 'operation-constants.ts'), operationConstants)
fs.writeFileSync(
  path.join(generatedDir, 'specs-version.ts'),
  `// Generated by scripts/codegen.ts from the @kasakame/contracts version.\nexport const SPECS_VERSION = ${JSON.stringify(contracts.version)}\n`,
)

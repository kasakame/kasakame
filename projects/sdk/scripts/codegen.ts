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
fs.writeFileSync(
  path.join(generatedDir, 'specs-version.ts'),
  `// Generated by scripts/codegen.ts from the @kasakame/contracts version.\n/** Contracts package version these clients were generated from. */\nexport const SPECS_VERSION = ${JSON.stringify(contracts.version)}\n`,
)

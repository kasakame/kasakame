import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import process from 'node:process'

interface CodeOverrides {
  messageCodes?: Record<string, string>
  messageAliases?: Record<string, string>
  codeTypes?: Record<string, string>
}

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

const overrides = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'contract-code-overrides.json'), 'utf8')) as CodeOverrides
const contractCodes = contractCodeData(contractErrorMessages(specs), overrides)

/**
 * Collect every contract assert message from the ARC-56 source maps.
 *
 * @param specFiles The ARC-56 spec paths.
 * @returns The unique messages, longest first so a generic simulate text matches the most specific assert.
 */
function contractErrorMessages(specFiles: string[]): string[] {
  const messages = new Set<string>()
  for (const specFile of specFiles) {
    const spec = JSON.parse(fs.readFileSync(specFile, 'utf8')) as {
      sourceInfo?: Record<string, { sourceInfo?: { errorMessage?: unknown }[] } | undefined>
    }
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

interface ContractCodeData {
  messages: string[]
  codes: string[]
  byMessage: Record<string, string>
  typeByCode: Record<string, string>
}

/**
 * Resolve the final contract codes, message map, and failure types.
 *
 * @param messages The unique contract assert messages.
 * @param codeOverrides The explicit code and type overrides.
 * @returns The generated registry data.
 */
function contractCodeData(messages: string[], codeOverrides: CodeOverrides): ContractCodeData {
  const messageCodes = codeOverrides.messageCodes ?? {}
  for (const message of Object.keys(messageCodes)) {
    if (!messages.includes(message)) throw new Error(`code override targets an unknown contract message: ${message}`)
  }
  const byMessage: Record<string, string> = {}
  for (const message of messages) byMessage[message] = messageCodes[message] ?? slugify(message)
  const codes = [...new Set(Object.values(byMessage))].sort()
  const codeSet = new Set(codes)
  for (const [message, code] of Object.entries(codeOverrides.messageAliases ?? {})) {
    if (!codeSet.has(code)) throw new Error(`message alias "${message}" targets an unknown code: ${code}`)
    byMessage[message] = code
  }
  const typeByCode = codeOverrides.codeTypes ?? {}
  for (const code of Object.keys(typeByCode)) {
    if (!codeSet.has(code)) throw new Error(`type override targets an unknown code: ${code}`)
  }
  return { messages, codes, byMessage, typeByCode }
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
    '// Generated by scripts/codegen.ts from the ARC-56 sourceInfo maps and scripts/contract-code-overrides.json.',
    '',
    '/** Unique contract assert messages, longest first. */',
    `export const CONTRACT_ERROR_MESSAGES = ${JSON.stringify(contractCodes.messages, null, 2)} as const`,
    '/** Stable code for every generated contract assert, sorted and deduplicated. */',
    `export const CONTRACT_ERROR_CODES = ${JSON.stringify(contractCodes.codes, null, 2)} as const`,
    '/** Stable code for a generated contract assert. */',
    'export type ContractErrorCode = (typeof CONTRACT_ERROR_CODES)[number]',
    '/** Resolved code for each contract assert message and explicit alias. */',
    `export const CONTRACT_ERROR_BY_MESSAGE: Readonly<Partial<Record<string, ContractErrorCode>>> = ${JSON.stringify(contractCodes.byMessage, null, 2)}`,
    '',
  ].join('\n'),
)
fs.writeFileSync(
  path.join(generatedDir, 'contract-error-types.ts'),
  [
    '// Generated by scripts/codegen.ts from scripts/contract-code-overrides.json.',
    "import type { ContractErrorCode } from './contract-errors.js'",
    "import type { SdkErrorType } from '../runtime/sdk-error.js'",
    '',
    '/** Failure type override for codes that drive a retry or a different recovery path. */',
    `export const ERROR_TYPE_BY_CODE: Readonly<Partial<Record<ContractErrorCode, SdkErrorType>>> = ${JSON.stringify(contractCodes.typeByCode, null, 2)}`,
    '',
  ].join('\n'),
)
fs.writeFileSync(
  path.join(generatedDir, 'specs-version.ts'),
  `// Generated by scripts/codegen.ts from the @kasakame/contracts version.\nexport const SPECS_VERSION = ${JSON.stringify(contracts.version)}\n`,
)

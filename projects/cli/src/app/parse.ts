import { MAX_UINT64 } from '@kasakame/constants'
import type { SdkLogLevel } from '@kasakame/sdk'
import { parseArgs } from 'node:util'
import type { CliOptions, CommandName, NetworkName, SignerName } from '../options.js'

const TESTNET_VAULT_APP_ID = 778736545n
const TESTNET_REGISTRY_APP_ID = 778736539n

// A transaction command takes the command plus one app id.
const TRANSACTION_POSITIONALS = 2

interface ParsedValues {
  network?: string
  vault?: string
  registry?: string
  signer?: string
  'mnemonic-file'?: string
  address?: string
  pledge?: string
  all?: boolean
  'dry-run'?: boolean
  'log-level'?: string
  verbose?: boolean
}

/**
 * Parse and validate the CLI arguments.
 *
 * @param argv Command-line arguments, excluding the node binary and script path.
 * @returns The resolved command and options.
 */
export function parseCliOptions(argv: string[]): CliOptions {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: {
      network: { type: 'string' },
      vault: { type: 'string' },
      registry: { type: 'string' },
      signer: { type: 'string' },
      'mnemonic-file': { type: 'string' },
      address: { type: 'string' },
      pledge: { type: 'string' },
      all: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      'log-level': { type: 'string' },
      verbose: { type: 'boolean' },
    },
  })

  const command = parseCommand(positionals)
  const network = parseNetwork(values.network)
  if ((command === 'login' || command === 'logout') && network !== 'testnet') {
    throw new Error(`${command} is only available on testnet`)
  }

  const signer = parseSigner(values.signer, command, network)
  validateFlags(values, command, signer)
  const { appId, vaultAppId, registryAppId } = resolveAppIds(values, positionals, command, network)

  const options: CliOptions = { command, network, signer, dryRun: values['dry-run'] ?? false }
  if (appId !== undefined) options.appId = appId
  if (vaultAppId !== undefined) options.vaultAppId = vaultAppId
  if (registryAppId !== undefined) options.registryAppId = registryAppId
  const mnemonicFile = values['mnemonic-file']
  if (mnemonicFile !== undefined) options.mnemonicFile = mnemonicFile
  if (values.address !== undefined) options.address = values.address
  if (values.pledge !== undefined) options.pledge = parsePledge(values.pledge)
  if (values.all === true) options.all = true
  const logLevel = parseLogLevel(values['log-level'], values.verbose === true)
  if (logLevel !== undefined) options.logLevel = logLevel
  return options
}

function parseCommand(positionals: string[]): CommandName {
  const [command] = positionals
  if (!isCommand(command)) {
    throw new Error(`Unknown command: ${command ?? ''}`)
  }
  return command
}

function validateFlags(values: ParsedValues, command: CommandName, signer: SignerName): void {
  const selection = command === 'refund' || command === 'withdraw'
  const read = isReadCommand(command)

  if (values.pledge !== undefined && !selection) {
    throw new Error('--pledge is only valid with refund or withdraw')
  }
  if (values.all === true && !selection) {
    throw new Error('--all is only valid with refund or withdraw')
  }
  if (values.pledge !== undefined && values.all === true) {
    throw new Error('--pledge and --all cannot be combined')
  }

  if (values.address !== undefined && !read && signer !== 'mnemonic') {
    throw new Error('--address is only valid with pledges or campaigns, or with --signer mnemonic')
  }

  if (values['mnemonic-file'] !== undefined && signer !== 'mnemonic') {
    throw new Error('--mnemonic-file requires --signer mnemonic')
  }

  if (values['dry-run'] === true && !isTransactionCommand(command)) {
    throw new Error('--dry-run is only valid with a write command')
  }
}

interface ResolvedAppIds {
  appId?: bigint | undefined
  vaultAppId?: bigint | undefined
  registryAppId?: bigint | undefined
}

function resolveVaultAppId(values: ParsedValues, needsChain: boolean, network: NetworkName): bigint | undefined {
  if (values.vault !== undefined) return parsePositiveAppId(values.vault, '--vault')
  if (needsChain && network === 'testnet') return TESTNET_VAULT_APP_ID
  return undefined
}

function resolveRegistryAppId(values: ParsedValues, needsChain: boolean, network: NetworkName): bigint | undefined {
  if (values.registry !== undefined) return parseRegistryAppId(values.registry)
  if (needsChain && network === 'testnet') return TESTNET_REGISTRY_APP_ID
  return undefined
}

function resolveAppIds(values: ParsedValues, positionals: string[], command: CommandName, network: NetworkName): ResolvedAppIds {
  const transaction = isTransactionCommand(command)
  const needsChain = transaction || isReadCommand(command)

  let appId: bigint | undefined
  if (transaction) {
    const [, rawAppId] = positionals
    if (rawAppId === undefined || positionals.length !== TRANSACTION_POSITIONALS) {
      throw new Error(`${command} requires exactly one app id`)
    }
    appId = parsePositiveAppId(rawAppId, 'App id')
  } else if (positionals.length !== 1) {
    throw new Error(`${command} does not take an app id`)
  }

  const vaultAppId = resolveVaultAppId(values, needsChain, network)
  if (needsChain && vaultAppId === undefined) {
    throw new Error(`--vault is required on ${network}`)
  }

  const registryAppId = resolveRegistryAppId(values, needsChain, network)

  return { appId, vaultAppId, registryAppId }
}

function isCommand(value: string | undefined): value is CommandName {
  return (
    value === 'login' ||
    value === 'whoami' ||
    value === 'logout' ||
    value === 'pledges' ||
    value === 'campaigns' ||
    value === 'refund' ||
    value === 'withdraw' ||
    value === 'claim' ||
    value === 'abort' ||
    value === 'delete' ||
    value === 'settle-open' ||
    value === 'finalize' ||
    value === 'release-claimed'
  )
}

function isTransactionCommand(
  command: CommandName,
): command is 'refund' | 'withdraw' | 'claim' | 'abort' | 'delete' | 'settle-open' | 'finalize' | 'release-claimed' {
  return (
    command === 'refund' ||
    command === 'withdraw' ||
    command === 'claim' ||
    command === 'abort' ||
    command === 'delete' ||
    command === 'settle-open' ||
    command === 'finalize' ||
    command === 'release-claimed'
  )
}

function isReadCommand(command: CommandName): command is 'pledges' | 'campaigns' {
  return command === 'pledges' || command === 'campaigns'
}

function parseNetwork(value: string | undefined): NetworkName {
  const network = value ?? 'testnet'
  if (network === 'testnet' || network === 'localnet' || network === 'custom') {
    return network
  }
  if (network === 'mainnet') {
    throw new Error('MainNet is not supported yet')
  }
  throw new Error(`Unknown network: ${network}`)
}

function parseSigner(value: string | undefined, command: CommandName, network: NetworkName): SignerName {
  const signer = value ?? (network === 'testnet' ? 'wallet' : 'mnemonic')
  if (signer !== 'wallet' && signer !== 'mnemonic') {
    throw new Error(`Unknown signer: ${signer}`)
  }
  if ((command === 'login' || command === 'logout') && signer !== 'wallet') {
    throw new Error(`${command} only supports --signer wallet`)
  }
  if (signer === 'wallet' && network !== 'testnet') {
    throw new Error(`WalletConnect wallets do not support ${network}; use --signer mnemonic`)
  }
  return signer
}

/**
 * Bound an application id to the AVM's uint64 range.
 *
 * @param appId Parsed application id.
 * @param name Option name for the error message.
 * @returns The validated application id.
 */
function assertUint64(appId: bigint, name: string): bigint {
  if (appId > MAX_UINT64) {
    throw new Error(`${name} must be at most ${MAX_UINT64.toString()}`)
  }
  return appId
}

function parsePositiveAppId(value: string, name: string): bigint {
  if (!/^\d+$/u.test(value)) {
    throw new Error(`${name} must be a positive integer`)
  }
  const appId = BigInt(value)
  if (appId <= 0n) {
    throw new Error(`${name} must be a positive integer`)
  }
  return assertUint64(appId, name)
}

function parseRegistryAppId(value: string): bigint {
  if (!/^\d+$/u.test(value)) {
    throw new Error('--registry must be a non-negative integer')
  }
  return assertUint64(BigInt(value), '--registry')
}

function parsePledge(value: string): number {
  if (!/^\d+$/u.test(value)) {
    throw new Error('--pledge must be a non-negative integer')
  }
  const pledge = Number(value)
  if (!Number.isSafeInteger(pledge)) {
    throw new TypeError('--pledge must be a non-negative integer')
  }
  return pledge
}

function parseLogLevel(value: string | undefined, verbose: boolean): SdkLogLevel | undefined {
  if (value === undefined) return verbose ? 'debug' : undefined
  if (value === 'debug' || value === 'info' || value === 'warn' || value === 'error') return value
  throw new Error('--log-level must be debug, info, warn, or error')
}

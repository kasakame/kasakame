import { createCommandContext } from '../commands/context.js'
import {
  runCampaigns,
  runClaim,
  runDelete,
  runFinalize,
  runLogin,
  runLogout,
  runPledges,
  runRefund,
  runReleaseClaimed,
  runSettleOpen,
  runWhoami,
  runWithdraw,
} from '../commands/index.js'
import { cliErrorMessage } from '../commands/shared/error-messages.js'
import type { CliOptions } from '../options.js'
import { configureNetwork } from './network.js'
import { parseCliOptions } from './parse.js'
import { USAGE } from './usage.js'

function dispatch(options: CliOptions, context: ReturnType<typeof createCommandContext>): Promise<number> {
  switch (options.command) {
    case 'login':
      return runLogin(context)
    case 'whoami':
      return runWhoami(context)
    case 'logout':
      return runLogout(context)
    case 'pledges':
      configureNetwork(options)
      return runPledges(context)
    case 'campaigns':
      configureNetwork(options)
      return runCampaigns(context)
    case 'refund':
      configureNetwork(options)
      return runRefund(context)
    case 'withdraw':
      configureNetwork(options)
      return runWithdraw(context)
    case 'claim':
      configureNetwork(options)
      return runClaim(context)
    case 'delete':
      configureNetwork(options)
      return runDelete(context)
    case 'settle-open':
      configureNetwork(options)
      return runSettleOpen(context)
    case 'finalize':
      configureNetwork(options)
      return runFinalize(context)
    case 'release-claimed':
      configureNetwork(options)
      return runReleaseClaimed(context)
  }
  /* v8 ignore next - the command union is exhaustive; keeps noImplicitReturns satisfied */
  return Promise.resolve(1)
}

function reportError(error: unknown, options: CliOptions | undefined): void {
  const message = cliErrorMessage(error, options?.command, options?.appId)
  console.error(`Error: ${message}`)
  if (options?.logLevel === 'debug' && error instanceof Error && message !== error.message) {
    console.error(`[detail] ${error.message}`)
  }
}

/**
 * Run the CLI.
 *
 * @param argv Command-line arguments, excluding the node binary and script path.
 * @returns Process exit code.
 */
export async function run(argv: string[]): Promise<number> {
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE)
    return 0
  }

  let options: CliOptions | undefined
  let context: ReturnType<typeof createCommandContext> | undefined
  try {
    options = parseCliOptions(argv)
    context = createCommandContext(options)
    return await dispatch(options, context)
  } catch (error) {
    reportError(error, options)
    return 1
  } finally {
    await context?.close()
  }
}

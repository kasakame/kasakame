import { createCommandContext } from '../commands/context.js'
import {
  runAbort,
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
import { reportFailure } from '../commands/shared/error-messages.js'
import { logCli, setCliLogLevel } from '../log.js'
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
    case 'abort':
      configureNetwork(options)
      return runAbort(context)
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
  let exitCode = 1
  try {
    options = parseCliOptions(argv)
    setCliLogLevel(options.logLevel)
    logCli('debug', 'cli.start', {
      command: options.command,
      network: options.network,
      ...(options.appId === undefined ? {} : { appId: options.appId.toString() }),
      dryRun: options.dryRun,
    })
    context = createCommandContext(options)
    exitCode = await dispatch(options, context)
    return exitCode
  } catch (error) {
    reportFailure('Error', error, options)
    return exitCode
  } finally {
    await context?.close()
    if (options !== undefined) {
      logCli('debug', 'cli.exit', { command: options.command, exitCode })
    }
    setCliLogLevel(undefined)
  }
}

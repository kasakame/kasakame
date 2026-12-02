import { Config } from '@algorandfoundation/algokit-utils'
import type { Logger } from '@algorandfoundation/algokit-utils/types/logging'
import { consoleLogger, infoConsoleLogger, nullLogger, warningConsoleLogger } from '@algorandfoundation/algokit-utils/types/logging'

/** The levels `KASAKAME_TEST_LOG` accepts. */
export type TestLogLevel = 'silent' | 'info' | 'warn' | 'error' | 'debug'

const TEST_LOG_LEVELS: readonly TestLogLevel[] = ['silent', 'info', 'warn', 'error', 'debug']

const errorConsoleLogger: Logger = {
  ...nullLogger,
  error: (message, ...optionalParams) => {
    console.error(message, ...optionalParams)
  },
}

const LOGGERS: Readonly<Record<TestLogLevel, Logger>> = {
  silent: nullLogger,
  info: infoConsoleLogger,
  warn: warningConsoleLogger,
  error: errorConsoleLogger,
  debug: consoleLogger,
}

/**
 * Narrow a string to an accepted test log level.
 *
 * @param value The raw `KASAKAME_TEST_LOG` value.
 * @returns True for `silent`, `info`, `warn`, `error`, or `debug`.
 */
function isTestLogLevel(value: string): value is TestLogLevel {
  return TEST_LOG_LEVELS.some((level) => level === value)
}

/**
 * The `KASAKAME_TEST_LOG` level; unset or empty means silent.
 *
 * @returns The validated test log level.
 * @throws {Error} When the value is not one of the accepted levels.
 */
export function testLogLevel(): TestLogLevel {
  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- an empty variable means the default silent level.
  const value = process.env.KASAKAME_TEST_LOG || 'silent'
  if (!isTestLogLevel(value)) {
    throw new Error(`KASAKAME_TEST_LOG=${value} must be silent, info, warn, error, or debug`)
  }
  return value
}

/**
 * Configure AlgoKit Utils logging for a test run from `KASAKAME_TEST_LOG`; silent by default.
 *
 * @throws {Error} When `KASAKAME_TEST_LOG` is not `silent`, `info`, `warn`, `error`, or `debug`.
 */
export function configureTestLogging(): void {
  Config.configure({ logger: LOGGERS[testLogLevel()] })
}

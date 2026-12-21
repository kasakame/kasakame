/** Dev-server endpoint that receives forwarded browser logs. */
export const DEV_LOG_ENDPOINT = '/__kasakame_log'

/** Console channels forwarded to the dev server. */
export const BROWSER_LOG_LEVELS = ['log', 'debug', 'info', 'warn', 'error'] as const

/** Console channel name accepted by the dev log endpoint. */
export type BrowserLogLevel = (typeof BROWSER_LOG_LEVELS)[number]
type ConsoleFunction = (...data: unknown[]) => void

function formatError(error: Error): string {
  return error.stack ?? `${error.name}: ${error.message}`
}

/**
 * Safer inspection for a browser console argument, including errors, bigint, and circular objects.
 *
 * @param value Console argument.
 * @returns A printable string, never throwing.
 */
export function formatLogValue(value: unknown): string {
  if (typeof value === 'string') return value
  try {
    if (typeof value === 'bigint') return `${value.toString()}n`
    if (value instanceof Error) return formatError(value)
    if (value === undefined || typeof value === 'function' || typeof value === 'symbol') return String(value)
    const seen = new WeakSet()
    const serialized: unknown = JSON.stringify(value, (_key, item: unknown) => {
      if (typeof item === 'bigint' || typeof item === 'function' || typeof item === 'symbol') return String(item)
      if (item instanceof Error) return { name: item.name, message: item.message, stack: item.stack }
      if (typeof item === 'object' && item !== null) {
        if (seen.has(item)) return '[Circular]'
        seen.add(item)
      }
      return item
    })
    return typeof serialized === 'string' ? serialized : 'undefined'
  } catch {
    return '[Unserializable]'
  }
}

/**
 * Mirror browser console output and uncaught errors to the Vite dev server, leaving console behavior unchanged.
 *
 * @param endpoint Dev-server endpoint receiving JSON log entries.
 * @returns Cleanup function restoring console methods and window listeners.
 */
export function installDevLogForwarding(endpoint: string = DEV_LOG_ENDPOINT): () => void {
  const browserConsole = globalThis.console
  const send = (level: BrowserLogLevel, message: string): void => {
    let request: Promise<unknown>
    try {
      request = globalThis.fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ level, message }),
        keepalive: true,
      })
    } catch {
      request = Promise.resolve()
    }
    void request.catch(() => undefined)
  }

  const originals = BROWSER_LOG_LEVELS.map((method) => {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- Console methods are invoked with the console receiver.
    const original = browserConsole[method]
    browserConsole[method] = (...args: unknown[]): void => {
      original.apply(browserConsole, args)
      send(method, args.map(formatLogValue).join(' '))
    }
    return { method, original }
  })

  const forwardError = (event: ErrorEvent): void => {
    const detail = event.error instanceof Error ? formatError(event.error) : event.message
    send('error', `Uncaught error: ${detail}`)
  }
  const forwardRejection = (event: Event): void => {
    const reason: unknown = Reflect.get(event, 'reason')
    send('error', `Unhandled rejection: ${formatLogValue(reason)}`)
  }
  globalThis.addEventListener('error', forwardError)
  globalThis.addEventListener('unhandledrejection', forwardRejection)

  return () => {
    for (const { method, original } of originals) {
      const consoleMethod: ConsoleFunction = original
      browserConsole[method] = consoleMethod
    }
    globalThis.removeEventListener('error', forwardError)
    globalThis.removeEventListener('unhandledrejection', forwardRejection)
  }
}

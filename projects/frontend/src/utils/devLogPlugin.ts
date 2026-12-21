import type { HtmlTagDescriptor, Logger, Plugin } from 'vite'
import type { BrowserLogLevel } from './devLogClient'
import { BROWSER_LOG_LEVELS, DEV_LOG_ENDPOINT } from './devLogClient'
import { isRecord } from './isRecord'

const MAX_BROWSER_LOG_BODY_BYTES = 65_536
const LOG_LEVELS = new Set<string>(BROWSER_LOG_LEVELS)

/** Logger subset needed to print forwarded browser entries. */
export type BrowserLogWriter = Pick<Logger, 'info'>

interface BrowserLogPayload {
  level: BrowserLogLevel
  message: string
}

/** Request surface the dev log middleware reads. */
export interface BrowserLogRequest {
  readonly method?: string | undefined
  on: (event: 'data' | 'end', listener: (chunk: Uint8Array) => void) => unknown
}

/** Response surface the dev log middleware writes. */
export interface BrowserLogResponse {
  statusCode: number
  end: () => void
}

/** Minimal connect server surface needed to register the log middleware. */
export interface BrowserLogMiddlewareHost {
  middlewares: { use: (path: string, handler: (request: BrowserLogRequest, response: BrowserLogResponse) => void) => unknown }
  config: { logger: BrowserLogWriter }
}

function isBrowserLogLevel(value: unknown): value is BrowserLogLevel {
  return typeof value === 'string' && LOG_LEVELS.has(value)
}

/**
 * Parse a browser log request body into a validated entry.
 *
 * @param body Raw JSON request body.
 * @returns The validated entry, or undefined for malformed input.
 */
export function parseBrowserLogPayload(body: string): BrowserLogPayload | undefined {
  try {
    const parsed: unknown = JSON.parse(body)
    if (!isRecord(parsed) || !isBrowserLogLevel(parsed['level']) || typeof parsed['message'] !== 'string') return undefined
    return { level: parsed['level'], message: parsed['message'] }
  } catch {
    return undefined
  }
}

function writeBrowserLog(logger: BrowserLogWriter, payload: BrowserLogPayload): void {
  // Use info so redirected `> file` output captures every level; Vite warn/error write to stderr.
  logger.info(`[browser:${payload.level}] ${payload.message}`)
}

/**
 * Create the connect middleware that receives browser logs from the dev client.
 *
 * @param logger Vite dev-server logger.
 * @returns Connect middleware writing validated entries to the terminal.
 */
export function createBrowserLogMiddleware(logger: BrowserLogWriter): (request: BrowserLogRequest, response: BrowserLogResponse) => void {
  return (request, response) => {
    if (request.method !== 'POST') {
      response.statusCode = 405
      response.end()
      return
    }
    const chunks: Uint8Array[] = []
    let totalBytes = 0
    let tooLarge = false
    request.on('data', (chunk: Uint8Array) => {
      if (tooLarge) return
      totalBytes += chunk.byteLength
      if (totalBytes > MAX_BROWSER_LOG_BODY_BYTES) {
        tooLarge = true
        chunks.length = 0
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => {
      if (tooLarge) {
        response.statusCode = 413
        response.end()
        return
      }
      const bytes = new Uint8Array(totalBytes)
      let offset = 0
      for (const chunk of chunks) {
        bytes.set(chunk, offset)
        offset += chunk.byteLength
      }
      const payload = parseBrowserLogPayload(new TextDecoder().decode(bytes))
      if (payload === undefined) {
        response.statusCode = 400
        response.end()
        return
      }
      writeBrowserLog(logger, payload)
      response.statusCode = 204
      response.end()
    })
  }
}

/**
 * Register the browser log middleware on the dev server.
 *
 * @param server Dev-server surface receiving the middleware.
 */
export function registerBrowserLogMiddleware(server: BrowserLogMiddlewareHost): void {
  server.middlewares.use(DEV_LOG_ENDPOINT, createBrowserLogMiddleware(server.config.logger))
}

/**
 * Dev-only HTML tag that loads the browser log bridge before the app modules.
 *
 * @returns HTML tag descriptor injected into the dev document head.
 */
export function devLogClientTags(): HtmlTagDescriptor[] {
  return [
    {
      tag: 'script',
      attrs: { type: 'module' },
      children: `import { installDevLogForwarding } from '/src/utils/devLogClient.ts'\ninstallDevLogForwarding()`,
      injectTo: 'head-prepend',
    },
  ]
}

/**
 * Vite dev-only plugin forwarding browser console output to the terminal.
 *
 * @returns Vite plugin active only while serving.
 */
export function browserLogForwarding(): Plugin {
  return {
    name: 'kasakame-browser-log-forwarding',
    apply: 'serve',
    configureServer: registerBrowserLogMiddleware,
    transformIndexHtml: {
      order: 'pre',
      handler: devLogClientTags,
    },
  }
}

import type { HtmlTagDescriptor } from 'vite'
import { describe, expect, it, vi } from 'vitest'
import { DEV_LOG_ENDPOINT } from './devLogClient'
import type { BrowserLogRequest, BrowserLogResponse, BrowserLogWriter } from './devLogPlugin'
import {
  browserLogForwarding,
  createBrowserLogMiddleware,
  devLogClientTags,
  parseBrowserLogPayload,
  registerBrowserLogMiddleware,
} from './devLogPlugin'

const OVERSIZED_BODY_BYTES = 70 * 1024

interface LoggedResponse extends BrowserLogResponse {
  ended: boolean
}

function devLogClientTag(): HtmlTagDescriptor {
  const [tag] = devLogClientTags()
  if (tag === undefined) throw new Error('expected a dev log client tag')
  return tag
}

function createRequest(method: string) {
  const dataListeners: ((chunk: Uint8Array) => void)[] = []
  const endListeners: ((chunk: Uint8Array) => void)[] = []
  const request: BrowserLogRequest = {
    method,
    on: (event, listener) => {
      if (event === 'data') dataListeners.push(listener)
      else endListeners.push(listener)
    },
  }
  return {
    request,
    deliver: (chunks: readonly (string | Uint8Array)[]) => {
      for (const chunk of chunks) {
        const bytes = typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk
        for (const listener of dataListeners) listener(bytes)
      }
      for (const listener of endListeners) listener(new Uint8Array())
    },
  }
}

function createResponse(): LoggedResponse {
  const response: LoggedResponse = {
    statusCode: 0,
    ended: false,
    end: () => {
      response.ended = true
    },
  }
  return response
}

function deliver(
  logger: BrowserLogWriter,
  method: string,
  chunks: readonly (string | Uint8Array)[],
): BrowserLogResponse & { ended: boolean } {
  const { request, deliver: send } = createRequest(method)
  const response = createResponse()
  createBrowserLogMiddleware(logger)(request, response)
  send(chunks)
  return response
}

describe('parseBrowserLogPayload', () => {
  it('accepts valid levels and messages and rejects malformed payloads', () => {
    expect(parseBrowserLogPayload(JSON.stringify({ level: 'info', message: 'hello' }))).toStrictEqual({
      level: 'info',
      message: 'hello',
    })
    expect(parseBrowserLogPayload('not json')).toBeUndefined()
    expect(parseBrowserLogPayload('null')).toBeUndefined()
    expect(parseBrowserLogPayload(JSON.stringify({ level: 'trace', message: 'x' }))).toBeUndefined()
    expect(parseBrowserLogPayload(JSON.stringify({ level: 'log', message: 1 }))).toBeUndefined()
  })
})

describe('createBrowserLogMiddleware', () => {
  it('prints validated entries with a browser prefix and rejects invalid requests', () => {
    const logger = { info: vi.fn<(message: string) => void>() }

    const getResponse = deliver(logger, 'GET', [])
    expect(getResponse.statusCode).toBe(405)
    expect(getResponse.ended).toBe(true)

    expect(deliver(logger, 'POST', ['not json']).statusCode).toBe(400)
    expect(deliver(logger, 'POST', [JSON.stringify({ level: 'trace', message: 'x' })]).statusCode).toBe(400)
    expect(deliver(logger, 'POST', [JSON.stringify({ level: 'log', message: 1 })]).statusCode).toBe(400)

    const splitPayload = new TextEncoder().encode(JSON.stringify({ level: 'log', message: 'héllo 🦀' }))
    const splitIndex = splitPayload.indexOf(0xc3) + 1
    expect(deliver(logger, 'POST', [splitPayload.subarray(0, splitIndex), splitPayload.subarray(splitIndex)]).statusCode).toBe(204)
    expect(deliver(logger, 'POST', [JSON.stringify({ level: 'debug', message: 'details' })]).statusCode).toBe(204)
    expect(deliver(logger, 'POST', [JSON.stringify({ level: 'warn', message: 'careful' })]).statusCode).toBe(204)
    expect(deliver(logger, 'POST', [JSON.stringify({ level: 'error', message: 'broken' })]).statusCode).toBe(204)

    const oversizedBody = JSON.stringify({ level: 'log', message: 'x'.repeat(OVERSIZED_BODY_BYTES) })
    const half = Math.floor(oversizedBody.length / 2)
    const oversizedResponse = deliver(logger, 'POST', [oversizedBody.slice(0, half), oversizedBody.slice(half), 'ignored'])
    expect(oversizedResponse.statusCode).toBe(413)

    expect(logger.info.mock.calls).toStrictEqual([
      ['[browser:log] héllo 🦀'],
      ['[browser:debug] details'],
      ['[browser:warn] careful'],
      ['[browser:error] broken'],
    ])
  })
})

describe('browserLogForwarding', () => {
  it('is serve-only, registers the log middleware, and injects the client head script', () => {
    const plugin = browserLogForwarding()
    expect(plugin.name).toBe('kasakame-browser-log-forwarding')
    expect(plugin.apply).toBe('serve')
    expect(plugin.configureServer).toBe(registerBrowserLogMiddleware)

    const use = vi.fn<(path: string, handler: (request: BrowserLogRequest, response: BrowserLogResponse) => void) => void>()
    const logger: BrowserLogWriter = { info: vi.fn<(message: string) => void>() }
    registerBrowserLogMiddleware({ middlewares: { use }, config: { logger } })
    expect(use.mock.calls).toStrictEqual([[DEV_LOG_ENDPOINT, expect.any(Function)]])

    expect(plugin.transformIndexHtml).toMatchObject({
      order: 'pre',
      handler: devLogClientTags,
    })
    expect(devLogClientTag()).toMatchObject({
      tag: 'script',
      attrs: { type: 'module' },
      injectTo: 'head-prepend',
    })
    expect(devLogClientTag().children).toContain('/src/utils/devLogClient.ts')
  })
})

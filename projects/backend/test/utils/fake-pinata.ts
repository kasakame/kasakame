import type { IncomingHttpHeaders, IncomingMessage, Server, ServerResponse } from 'node:http'
import { createServer } from 'node:http'

const PIN_FILE_PATH = '/pinning/pinFileToIPFS'
const PIN_JSON_PATH = '/pinning/pinJSONToIPFS'
const UNPIN_PREFIX = '/pinning/unpin/'
const WAIT_INTERVAL_MS = 10
const WAIT_TIMEOUT_MS = 5_000
const CID_PREFIX = 'QmYwAPJzv9CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbd'
const CID_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

/** Behavior for incoming fake Pinata requests. */
type FakePinataMode = 'ok' | 'error' | 'hang'

/** One captured request to the local fake Pinata server. */
interface FakePinataRequest {
  method: string
  path: string
  contentType: string
  authorization: string
  body: Buffer
}

/** Local HTTP fake Pinata server state and controls. */
interface FakePinata {
  url: string
  requests: FakePinataRequest[]
  pinned: Set<string>
  unpinned: string[]
  mode: FakePinataMode
  delayMs: number
  waitForRequests: (count: number, timeoutMs?: number) => Promise<void>
  close: () => Promise<void>
}

function headerValue(headers: IncomingHttpHeaders, name: string): string {
  const value = headers[name]
  if (Array.isArray(value)) return value[0] ?? ''
  return value ?? ''
}

function readBody(request: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => {
      chunks.push(chunk)
    })
    request.on('end', () => {
      resolve(Buffer.concat(chunks))
    })
    request.on('error', reject)
  })
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

function sendJson(response: ServerResponse, status: number, body: Record<string, unknown>): void {
  response.writeHead(status, { 'content-type': 'application/json' })
  response.end(JSON.stringify(body))
}

function nextCid(index: number): string {
  return `${CID_PREFIX}${CID_ALPHABET.charAt(index % CID_ALPHABET.length)}`
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  state: FakePinata,
  allocateCid: () => string,
): Promise<void> {
  const body = await readBody(request)
  const method = request.method ?? ''
  const path = request.url ?? ''
  state.requests.push({
    method,
    path,
    contentType: headerValue(request.headers, 'content-type'),
    authorization: headerValue(request.headers, 'authorization'),
    body,
  })
  if (state.mode === 'hang') return
  if (state.delayMs > 0) await delay(state.delayMs)
  if (state.mode === 'error') {
    response.writeHead(500, { 'content-type': 'text/plain' })
    response.end('fake pinata failure')
    return
  }
  if (method === 'DELETE' && path.startsWith(UNPIN_PREFIX)) {
    const cid = decodeURIComponent(path.slice(UNPIN_PREFIX.length))
    if (state.pinned.delete(cid)) {
      state.unpinned.push(cid)
      sendJson(response, 200, {})
      return
    }
    sendJson(response, 404, {})
    return
  }
  if (method === 'POST' && (path === PIN_FILE_PATH || path === PIN_JSON_PATH)) {
    const cid = allocateCid()
    state.pinned.add(cid)
    sendJson(response, 200, { IpfsHash: cid })
    return
  }
  sendJson(response, 404, {})
}

async function closeServer(server: Server): Promise<void> {
  if (!server.listening) return
  const closed = new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error === undefined) resolve()
      else reject(error)
    })
  })
  server.closeAllConnections()
  await closed
}

async function waitForRequestCount(requests: FakePinataRequest[], count: number, timeoutMs = WAIT_TIMEOUT_MS): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (requests.length < count) {
    if (Date.now() > deadline) {
      throw new Error(`fake Pinata received ${String(requests.length)} of ${String(count)} expected requests`)
    }
    await delay(WAIT_INTERVAL_MS)
  }
}

/**
 * Start a local HTTP server that mimics the Pinata pin and unpin endpoints.
 *
 * @returns The fake server URL, captured requests, and controls.
 */
async function createFakePinata(): Promise<FakePinata> {
  let nextId = 0
  const allocateCid = (): string => {
    const cid = nextCid(nextId)
    nextId += 1
    return cid
  }
  const state: FakePinata = {
    url: '',
    requests: [],
    pinned: new Set<string>(),
    unpinned: [],
    mode: 'ok',
    delayMs: 0,
    waitForRequests: (count, timeoutMs) => waitForRequestCount(state.requests, count, timeoutMs),
    close: () => Promise.resolve(),
  }
  const server = createServer((request, response) => {
    void handleRequest(request, response, state, allocateCid).catch(() => {
      response.destroy()
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      resolve()
    })
  })
  const address = server.address()
  if (address === null || typeof address === 'string') {
    await closeServer(server)
    throw new Error('fake Pinata did not receive a TCP address')
  }
  state.url = `http://127.0.0.1:${String(address.port)}`
  state.close = () => closeServer(server)
  return state
}

export { createFakePinata }
export type { FakePinata }

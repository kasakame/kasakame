import type { ChildProcess } from 'node:child_process'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const BACKEND_DIR = fileURLToPath(new URL('../../', import.meta.url))
const ENTRY = path.join(BACKEND_DIR, 'dist/index.js')
const HOST = '127.0.0.1'
const APP_DOMAIN = 'localhost'
const APP_URI = 'http://localhost:5173'
const APP_ORIGIN = 'http://localhost:5173'
const EMAIL_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64')
const READY_TIMEOUT_MS = 15_000
const READY_INTERVAL_MS = 25
const READY_PROBE_TIMEOUT_MS = 1_000
const PROCESS_TIMEOUT_MS = 15_000
const STOP_TIMEOUT_MS = 15_000

/** Process result captured from a spawned backend or script. */
interface ProcessResult {
  code: number | null
  signal: NodeJS.Signals | null
  stdout: string
  stderr: string
}

/** Options for constructing a backend child environment. */
interface BackendEnvOptions {
  databaseUrl?: string
  pinataUrl?: string
}

/** A spawned compiled backend server. */
interface BackendHandle {
  baseUrl: string
  stop: (signal?: NodeJS.Signals) => Promise<ProcessResult>
}

interface TrackedProcess {
  child: ChildProcess
  stderr: () => string
  result: Promise<ProcessResult>
}

/**
 * Read the migrated integration test database URL set by Vitest global setup.
 *
 * @returns The test Postgres connection string.
 */
function testDatabaseUrl(): string {
  const url = process.env.DATABASE_URL
  if (url === undefined || url === '') throw new Error('DATABASE_URL is not set for backend integration tests')
  return url
}

/**
 * Build the environment for a spawned compiled backend or operator script.
 *
 * @param port Listen port for the backend.
 * @param options Database URL and fake Pinata URL overrides.
 * @returns A complete child environment.
 */
function backendEnv(port: number, options: BackendEnvOptions = {}): NodeJS.ProcessEnv {
  const databaseUrl = options.databaseUrl ?? testDatabaseUrl()
  return {
    HOST,
    PORT: String(port),
    DATABASE_URL: databaseUrl,
    APP_DOMAIN,
    APP_URI,
    EMAIL_ENCRYPTION_KEY,
    PINATA_JWT: 'test-jwt',
    PINATA_API_URL: options.pinataUrl ?? 'http://127.0.0.1:9',
    LOG_LEVEL: 'silent',
  }
}

/**
 * Reserve an ephemeral TCP port on loopback and release it for a spawned server.
 *
 * @returns An unused port number.
 */
async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, HOST, () => {
      const address = server.address()
      if (address === null || typeof address === 'string') {
        server.close()
        reject(new Error('could not allocate an ephemeral TCP port'))
        return
      }
      const { port } = address
      server.close((error) => {
        if (error === undefined) resolve(port)
        else reject(error)
      })
    })
  })
}

function spawnTracked(command: string, args: string[], env: NodeJS.ProcessEnv): TrackedProcess {
  const child = spawn(command, args, { cwd: BACKEND_DIR, env, stdio: ['ignore', 'pipe', 'pipe'] })
  let stdout = ''
  let stderr = ''
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', (chunk: string) => {
    stdout += chunk
  })
  child.stderr.on('data', (chunk: string) => {
    stderr += chunk
  })
  const result = new Promise<ProcessResult>((resolve, reject) => {
    child.once('error', reject)
    child.once('close', (code, signal) => {
      resolve({ code, signal, stdout, stderr })
    })
  })
  return { child, stderr: () => stderr, result }
}

async function waitForProcess(tracked: TrackedProcess, timeoutMs: number): Promise<ProcessResult> {
  const timer = setTimeout(() => {
    tracked.child.kill('SIGKILL')
  }, timeoutMs)
  try {
    return await tracked.result
  } finally {
    clearTimeout(timer)
  }
}

async function isLive(baseUrl: string): Promise<boolean> {
  try {
    const response = await fetch(`${baseUrl}/health/live`, { signal: AbortSignal.timeout(READY_PROBE_TIMEOUT_MS) })
    await response.text()
    return response.status === 200
  } catch {
    return false
  }
}

/**
 * Run the compiled backend entry point to completion, for fail-fast startup checks.
 *
 * @param env Complete child environment.
 * @param timeoutMs Maximum wait before killing the process.
 * @returns The exit code, signal, and captured streams.
 */
async function runEntry(env: NodeJS.ProcessEnv, timeoutMs = PROCESS_TIMEOUT_MS): Promise<ProcessResult> {
  return waitForProcess(spawnTracked(process.execPath, [ENTRY], env), timeoutMs)
}

/**
 * Run an npm script subprocess in `projects/backend` with the given arguments and environment overrides.
 *
 * @param script npm script name.
 * @param args Script arguments after `--`.
 * @param env Environment overrides merged over the current process environment.
 * @param timeoutMs Maximum wait before killing the process.
 * @returns The exit code, signal, and captured streams.
 */
async function runNpmScript(
  script: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  timeoutMs = PROCESS_TIMEOUT_MS,
): Promise<ProcessResult> {
  return waitForProcess(spawnTracked('npm', ['run', '--silent', script, '--', ...args], { ...process.env, ...env }), timeoutMs)
}

/**
 * Spawn `dist/index.js` on an ephemeral port and wait for liveness.
 *
 * @param options Database URL and fake Pinata URL overrides.
 * @returns The spawned backend handle.
 */
async function startBackend(options: BackendEnvOptions = {}): Promise<BackendHandle> {
  const port = await freePort()
  const env = backendEnv(port, options)
  const tracked = spawnTracked(process.execPath, [ENTRY], env)
  const baseUrl = `http://${HOST}:${String(port)}`
  const startedAt = Date.now()
  try {
    while (!(await isLive(baseUrl))) {
      if (tracked.child.exitCode !== null || tracked.child.signalCode !== null) {
        const result = await tracked.result
        throw new Error(`backend exited before becoming ready (code ${String(result.code)}):\n${result.stderr}`)
      }
      if (Date.now() - startedAt > READY_TIMEOUT_MS) {
        throw new Error(`backend did not become ready in time:\n${tracked.stderr()}`)
      }
      await delay(READY_INTERVAL_MS)
    }
  } catch (error) {
    if (tracked.child.exitCode === null && tracked.child.signalCode === null) tracked.child.kill('SIGKILL')
    await tracked.result.catch(() => undefined)
    throw error
  }
  const stop = async (signal: NodeJS.Signals = 'SIGTERM'): Promise<ProcessResult> => {
    if (tracked.child.exitCode === null && tracked.child.signalCode === null) tracked.child.kill(signal)
    return waitForProcess(tracked, STOP_TIMEOUT_MS)
  }
  return { baseUrl, stop }
}

export { APP_DOMAIN, APP_ORIGIN, APP_URI, BACKEND_DIR, backendEnv, freePort, runEntry, runNpmScript, startBackend, testDatabaseUrl }
export type { BackendEnvOptions, BackendHandle }

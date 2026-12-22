import { afterAll, afterEach, beforeEach } from 'vitest'
import { closeTestPool, resetTestDatabase } from './db.ts'
import type { FakePinata } from './fake-pinata.ts'
import { createFakePinata } from './fake-pinata.ts'
import type { BackendEnvOptions, BackendHandle } from './server.ts'
import { startBackend } from './server.ts'

const runningBackends: BackendHandle[] = []
const runningFakePinatas: FakePinata[] = []

async function settleAll(tasks: Promise<unknown>[]): Promise<void> {
  let failure: Error | undefined
  await Promise.all(
    tasks.map(async (task) => {
      try {
        await task
      } catch (error) {
        failure ??= error instanceof Error ? error : new Error(String(error))
      }
    }),
  )
  if (failure !== undefined) throw failure
}

/**
 * Register shared integration test lifecycle hooks for database reset and process cleanup.
 */
function useIntegrationLifecycle(): void {
  beforeEach(async () => {
    await resetTestDatabase()
  })

  afterEach(async () => {
    const backends = runningBackends.splice(0)
    const fakePinatas = runningFakePinatas.splice(0)
    try {
      await settleAll(backends.map((server) => server.stop()))
    } finally {
      await settleAll(fakePinatas.map((fake) => fake.close()))
    }
  })

  afterAll(async () => {
    try {
      await resetTestDatabase()
    } finally {
      await closeTestPool()
    }
  })
}

/**
 * Start a compiled backend server and stop it after the current test.
 *
 * @param options Database URL, fake Pinata URL, and environment overrides.
 * @returns The spawned backend handle.
 */
async function startTrackedBackend(options: BackendEnvOptions = {}): Promise<BackendHandle> {
  const backend = await startBackend(options)
  runningBackends.push(backend)
  return backend
}

/**
 * Start a local fake Pinata server and close it after the current test.
 *
 * @returns The fake Pinata server handle.
 */
async function createTrackedFakePinata(): Promise<FakePinata> {
  const fakePinata = await createFakePinata()
  runningFakePinatas.push(fakePinata)
  return fakePinata
}

export { createTrackedFakePinata, startTrackedBackend, useIntegrationLifecycle }

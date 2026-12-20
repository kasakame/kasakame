import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { closeTestPool, resetTestDatabase } from './utils/db.ts'
import type { FakePinata } from './utils/fake-pinata.ts'
import { createFakePinata } from './utils/fake-pinata.ts'
import { keypair, postJson, readJsonObject, readStringField, signIn } from './utils/http.ts'
import type { BackendHandle } from './utils/server.ts'
import { backendEnv, freePort, runEntry, startBackend } from './utils/server.ts'

const runningBackends: BackendHandle[] = []
const runningFakePinatas: FakePinata[] = []

beforeEach(async () => {
  await resetTestDatabase()
})

afterEach(async () => {
  const backends = runningBackends.splice(0)
  const fakePinatas = runningFakePinatas.splice(0)
  try {
    await Promise.all(backends.map((server) => server.stop()))
  } finally {
    await Promise.all(fakePinatas.map((fake) => fake.close()))
  }
})

afterAll(async () => {
  try {
    await resetTestDatabase()
  } finally {
    await closeTestPool()
  }
})

describe('backend process lifecycle', () => {
  it('fails fast with exit code 1 for missing or invalid environment', async () => {
    const missingDatabase = backendEnv(await freePort())
    delete missingDatabase.DATABASE_URL
    const invalidPort = backendEnv(await freePort())
    invalidPort.PORT = '0'
    const invalidPinata = backendEnv(await freePort())
    invalidPinata.PINATA_API_URL = 'not-a-url'

    const [missingResult, invalidPortResult, invalidPinataResult] = await Promise.all([
      runEntry(missingDatabase),
      runEntry(invalidPort),
      runEntry(invalidPinata),
    ])

    expect(missingResult.code).toBe(1)
    expect(missingResult.signal).toBeNull()
    expect(missingResult.stderr).toContain('DATABASE_URL is not set')
    expect(invalidPortResult.code).toBe(1)
    expect(invalidPortResult.signal).toBeNull()
    expect(invalidPortResult.stderr).toContain('PORT must be an integer between 1 and 65535')
    expect(invalidPinataResult.code).toBe(1)
    expect(invalidPinataResult.signal).toBeNull()
    expect(invalidPinataResult.stderr).toContain('PINATA_API_URL must be a valid http(s) URL')
  })

  it('reports readiness when Postgres is up and down', async () => {
    const up = await startBackend()
    runningBackends.push(up)
    const live = await fetch(`${up.baseUrl}/health/live`)
    expect(live.status).toBe(200)
    expect(await live.json()).toStrictEqual({ status: 'ok' })
    const ready = await fetch(`${up.baseUrl}/health/ready`)
    expect(ready.status).toBe(200)
    expect(await ready.json()).toStrictEqual({ status: 'ok' })
    const health = await fetch(`${up.baseUrl}/health`)
    expect(health.status).toBe(200)
    expect(await health.json()).toStrictEqual({ status: 'ok' })
    const stopped = await up.stop()
    expect(stopped.code).toBe(0)

    const closedPort = await freePort()
    const downDatabase = `postgresql://postgres:postgres@127.0.0.1:${String(closedPort)}/kasakame`
    const down = await startBackend({ databaseUrl: downDatabase })
    runningBackends.push(down)
    const downLive = await fetch(`${down.baseUrl}/health/live`)
    expect(downLive.status).toBe(200)
    expect(await downLive.json()).toStrictEqual({ status: 'ok' })
    const downHealth = await fetch(`${down.baseUrl}/health`)
    expect(downHealth.status).toBe(503)
    expect(await downHealth.json()).toStrictEqual({ status: 'unavailable' })
    const downReady = await fetch(`${down.baseUrl}/health/ready`)
    expect(downReady.status).toBe(503)
    expect(await downReady.json()).toStrictEqual({ status: 'unavailable' })
  })

  it('drains an in-flight request before exiting on SIGTERM', async () => {
    const fakePinata = await createFakePinata()
    runningFakePinatas.push(fakePinata)
    fakePinata.delayMs = 250
    const backend = await startBackend({ pinataUrl: fakePinata.url })
    runningBackends.push(backend)
    const account = keypair()
    const session = await signIn(backend.baseUrl, account)

    const upload = postJson(backend.baseUrl, '/uploads/metadata', { name: 'Kyogre', description: 'slow pin' }, { cookie: session.cookie })
    await fakePinata.waitForRequests(1)
    const stopping = backend.stop()
    const response = await upload

    expect(response.status).toBe(200)
    expect(readStringField(await readJsonObject(response), 'cid')).toMatch(/^Qm/u)
    const exit = await stopping
    expect(exit.code).toBe(0)
    expect(exit.signal).toBeNull()
  })
})

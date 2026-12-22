import { describe, expect, it } from 'vitest'
import { keypair, parseLogLines } from '../src/test-fixtures.ts'
import { createTrackedFakePinata, startTrackedBackend, useIntegrationLifecycle } from './utils/harness.ts'
import { postJson, readJsonObject, readStringField, signIn } from './utils/http.ts'
import { backendEnv, freePort, runEntry, TEST_PINATA_JWT, testDatabaseUrl } from './utils/server.ts'

useIntegrationLifecycle()

describe('backend process lifecycle', () => {
  it('fails fast with exit code 1 for missing or invalid environment', async () => {
    const missingDatabase = backendEnv(await freePort())
    delete missingDatabase.DATABASE_URL
    const invalidPort = backendEnv(await freePort())
    invalidPort.PORT = '0'
    const invalidPinata = backendEnv(await freePort())
    invalidPinata.PINATA_API_URL = 'not-a-url'
    const missingPinataJwt = backendEnv(await freePort())
    delete missingPinataJwt.PINATA_JWT
    const invalidDatabase = backendEnv(await freePort())
    invalidDatabase.DATABASE_URL = 'not-a-url'
    const invalidAppUri = backendEnv(await freePort())
    invalidAppUri.APP_URI = 'ftp://app.example'
    const invalidEmailKey = backendEnv(await freePort())
    invalidEmailKey.EMAIL_ENCRYPTION_KEY = 'not-base64'
    const missingAlgod = backendEnv(await freePort())
    missingAlgod.WATCHER_ENABLED = 'true'

    const [
      missingResult,
      invalidPortResult,
      invalidPinataResult,
      missingPinataResult,
      invalidDatabaseResult,
      invalidAppUriResult,
      invalidEmailResult,
      missingAlgodResult,
    ] = await Promise.all([
      runEntry(missingDatabase),
      runEntry(invalidPort),
      runEntry(invalidPinata),
      runEntry(missingPinataJwt),
      runEntry(invalidDatabase),
      runEntry(invalidAppUri),
      runEntry(invalidEmailKey),
      runEntry(missingAlgod),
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
    expect(missingPinataResult.code).toBe(1)
    expect(missingPinataResult.signal).toBeNull()
    expect(missingPinataResult.stderr).toContain('PINATA_JWT is not set')
    expect(invalidDatabaseResult.code).toBe(1)
    expect(invalidDatabaseResult.signal).toBeNull()
    expect(invalidDatabaseResult.stderr).toContain('DATABASE_URL must be a valid URL')
    expect(invalidAppUriResult.code).toBe(1)
    expect(invalidAppUriResult.signal).toBeNull()
    expect(invalidAppUriResult.stderr).toContain('APP_URI must be a valid http(s) URL')
    expect(invalidEmailResult.code).toBe(1)
    expect(invalidEmailResult.signal).toBeNull()
    expect(invalidEmailResult.stderr).toContain('EMAIL_ENCRYPTION_KEY must be a base64-encoded 32-byte key')
    expect(missingAlgodResult.code).toBe(1)
    expect(missingAlgodResult.signal).toBeNull()
    expect(missingAlgodResult.stderr).toContain('ALGOD_SERVER is not set')
  })

  it('reports readiness when Postgres is up and down', async () => {
    const up = await startTrackedBackend()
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
    const down = await startTrackedBackend({ databaseUrl: downDatabase })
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

  it('logs one non-secret startup summary', async () => {
    const backend = await startTrackedBackend({ env: { LOG_LEVEL: 'info' } })
    const stopped = await backend.stop()

    expect(stopped.code).toBe(0)
    const lines = parseLogLines(stopped.stdout)
    const summaries = lines.filter((line) => line['msg'] === 'backend startup summary')
    expect(summaries).toHaveLength(1)
    expect(summaries[0]).toMatchObject({
      host: '127.0.0.1',
      port: Number(new URL(backend.baseUrl).port),
      logLevel: 'info',
      dbPoolMax: 10,
      watcher: { enabled: false },
    })
    expect(stopped.stdout).not.toContain(TEST_PINATA_JWT)
    expect(stopped.stdout).not.toContain(testDatabaseUrl())
  })

  it('drains an in-flight request before exiting on SIGTERM', async () => {
    const fakePinata = await createTrackedFakePinata()
    fakePinata.delayMs = 250
    const backend = await startTrackedBackend({ pinataUrl: fakePinata.url })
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

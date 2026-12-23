import { describe, expect, it } from 'vitest'
import { createLogger } from './log-redaction.ts'
import { buildStartupSummary, loadConfig, loadDatabaseConfig, parseIpfsGateway, parseTrustProxy } from './startup.ts'
import { captureLogLines } from './test-fixtures.ts'

const EMAIL_KEY = Buffer.alloc(32, 7)

function env(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/kasakame',
    APP_DOMAIN: 'localhost',
    APP_URI: 'http://localhost:5173',
    EMAIL_ENCRYPTION_KEY: EMAIL_KEY.toString('base64'),
    PINATA_JWT: 'test-jwt',
    ...overrides,
  }
}

describe('parseTrustProxy', () => {
  it('defaults to off', () => {
    expect(parseTrustProxy(undefined)).toBe(false)
    expect(parseTrustProxy('  ')).toBe(false)
    expect(parseTrustProxy(' , ')).toBe(false)
  })

  it('rejects a hop count', () => {
    expect(() => parseTrustProxy('1')).toThrow(/proxy addresses/u)
    expect(() => parseTrustProxy('0')).toThrow(/proxy addresses/u)
  })

  it('parses valid IPv4, IPv6, and CIDR proxy entries', () => {
    expect(parseTrustProxy('127.0.0.1, 10.0.0.0/8, ::1, 2001:db8::/32')).toStrictEqual(['127.0.0.1', '10.0.0.0/8', '::1', '2001:db8::/32'])
    expect(parseTrustProxy('127.0.0.1,,10.0.0.0/8')).toStrictEqual(['127.0.0.1', '10.0.0.0/8'])
  })

  it('rejects mixed hop counts and malformed proxy entries', () => {
    for (const value of ['1,127.0.0.1', 'not-a-proxy', '127.0.0.1/33', '127.1', ':::']) {
      expect(() => parseTrustProxy(value)).toThrow(/TRUST_PROXY must list proxy addresses\/CIDRs; invalid entry/u)
    }
  })
})

describe('loadDatabaseConfig', () => {
  it('reads the connection string and defaults the pool size', () => {
    expect(loadDatabaseConfig(env())).toStrictEqual({
      databaseUrl: 'postgresql://user:pass@localhost:5432/kasakame',
      dbPoolMax: 10,
    })
  })

  it('accepts postgres and postgresql URLs and configured pool size', () => {
    expect(loadDatabaseConfig(env({ DATABASE_URL: 'postgres://user:pass@db/kasakame', DB_POOL_MAX: '3' }))).toStrictEqual({
      databaseUrl: 'postgres://user:pass@db/kasakame',
      dbPoolMax: 3,
    })
  })

  it('rejects missing, malformed, and non-postgres URLs', () => {
    expect(() => loadDatabaseConfig(env({ DATABASE_URL: '' }))).toThrow(/not set/u)
    expect(() => loadDatabaseConfig(env({ DATABASE_URL: 'not-a-url' }))).toThrow(/valid URL/u)
    expect(() => loadDatabaseConfig(env({ DATABASE_URL: 'mysql://user:pass@localhost/kasakame' }))).toThrow(/postgres URL/u)
  })

  it('rejects non-integer and out-of-range DB_POOL_MAX values', () => {
    for (const value of ['0', '101', 'abc', '']) {
      expect(() => loadDatabaseConfig(env({ DB_POOL_MAX: value }))).toThrow(/DB_POOL_MAX must be an integer between 1 and 100/u)
    }
  })
})

describe('loadConfig', () => {
  it('applies defaults and returns typed config', () => {
    const config = loadConfig(env())

    expect(config).toMatchObject({
      host: '127.0.0.1',
      port: 3001,
      logLevel: 'info',
      trustProxy: false,
      databaseUrl: 'postgresql://user:pass@localhost:5432/kasakame',
      dbPoolMax: 10,
      appDomain: 'localhost',
      appUri: 'http://localhost:5173',
      genesisHash: undefined,
      pinataJwt: 'test-jwt',
      pinataApiUrl: 'https://api.pinata.cloud',
      catalogStalenessThresholdMs: 300_000,
    })
    expect(Buffer.from(config.emailEncryptionKey)).toStrictEqual(EMAIL_KEY)
  })

  it('reads every configured value', () => {
    const genesisHash = Buffer.alloc(32, 7)
    const emailKey = Buffer.alloc(32, 9)
    const config = loadConfig(
      env({
        HOST: '0.0.0.0',
        PORT: '8080',
        LOG_LEVEL: ' DEBUG ',
        TRUST_PROXY: '127.0.0.1, 10.0.0.0/8',
        DB_POOL_MAX: '3',
        APP_DOMAIN: 'app.example',
        APP_URI: 'https://app.example',
        GENESIS_HASH: genesisHash.toString('base64'),
        EMAIL_ENCRYPTION_KEY: emailKey.toString('base64'),
        PINATA_JWT: 'another-jwt',
        PINATA_API_URL: 'http://127.0.0.1:9999/',
        CATALOG_STALENESS_THRESHOLD_MS: '120000',
      }),
    )

    expect(config).toMatchObject({
      host: '0.0.0.0',
      port: 8080,
      logLevel: 'debug',
      trustProxy: ['127.0.0.1', '10.0.0.0/8'],
      dbPoolMax: 3,
      appDomain: 'app.example',
      appUri: 'https://app.example',
      genesisHash,
      pinataJwt: 'another-jwt',
      pinataApiUrl: 'http://127.0.0.1:9999',
      catalogStalenessThresholdMs: 120_000,
    })
    expect(Buffer.from(config.emailEncryptionKey)).toStrictEqual(emailKey)
  })

  it('defaults blank HOST, PORT, and LOG_LEVEL values', () => {
    expect(loadConfig(env({ HOST: '  ', LOG_LEVEL: '   ' }))).toMatchObject({
      host: '127.0.0.1',
      port: 3001,
      logLevel: 'info',
    })
    expect(loadConfig(env({ PORT: undefined })).port).toBe(3001)
  })

  it('rejects invalid PORT and LOG_LEVEL values', () => {
    for (const port of ['0', '65536', '-1', '12.5', 'abc', '']) {
      expect(() => loadConfig(env({ PORT: port }))).toThrow(/PORT must be an integer between 1 and 65535/u)
    }
    expect(() => loadConfig(env({ LOG_LEVEL: 'verbose' }))).toThrow(
      /LOG_LEVEL must be one of fatal, error, warn, info, debug, trace, silent/u,
    )
  })

  it('rejects missing, malformed, and placeholder app settings', () => {
    expect(() => loadConfig(env({ APP_DOMAIN: '' }))).toThrow(/APP_DOMAIN is not set/u)
    expect(() => loadConfig(env({ APP_URI: '' }))).toThrow(/APP_URI is not set/u)
    for (const value of [
      'not-a-url',
      'ftp://app.example',
      'https://app.example/?x=1',
      'https://app.example/?',
      'https://app.example/#fragment',
      'https://app.example/#',
    ]) {
      expect(() => loadConfig(env({ APP_URI: value }))).toThrow(/APP_URI must be a valid http\(s\) URL/u)
    }
    expect(() => loadConfig(env({ PINATA_JWT: '' }))).toThrow(/PINATA_JWT is not set/u)
    expect(() => loadConfig(env({ PINATA_JWT: 'change-me' }))).toThrow(/PINATA_JWT is a placeholder/u)
  })

  it('defaults blank Pinata API URLs and rejects invalid ones', () => {
    expect(loadConfig(env({ PINATA_API_URL: '   ' })).pinataApiUrl).toBe('https://api.pinata.cloud')
    for (const value of ['not-a-url', 'ftp://pinata.example', 'https://api.pinata.cloud/?x=1', 'https://api.pinata.cloud/#fragment']) {
      expect(() => loadConfig(env({ PINATA_API_URL: value }))).toThrow(/PINATA_API_URL must be a valid http\(s\) URL/u)
    }
  })

  it('validates the catalog staleness threshold', () => {
    expect(loadConfig(env()).catalogStalenessThresholdMs).toBe(300_000)
    for (const value of ['0', '999', '86400001', 'abc', '']) {
      expect(() => loadConfig(env({ CATALOG_STALENESS_THRESHOLD_MS: value }))).toThrow(
        /CATALOG_STALENESS_THRESHOLD_MS must be an integer between 1000 and 86400000/u,
      )
    }
  })

  it('rejects malformed genesis hashes and accepts empty values as unset', () => {
    expect(loadConfig(env({ GENESIS_HASH: '' })).genesisHash).toBeUndefined()
    for (const genesisHash of ['   ', 'short', `${Buffer.alloc(32).toString('base64')}!`]) {
      expect(() => loadConfig(env({ GENESIS_HASH: genesisHash }))).toThrow(/GENESIS_HASH must be a base64-encoded 32-byte hash/u)
    }
  })

  it('rejects missing, placeholder, and malformed email encryption keys', () => {
    expect(() => loadConfig(env({ EMAIL_ENCRYPTION_KEY: '' }))).toThrow(/EMAIL_ENCRYPTION_KEY is not set/u)
    expect(() => loadConfig(env({ EMAIL_ENCRYPTION_KEY: 'change-me' }))).toThrow(/EMAIL_ENCRYPTION_KEY is a placeholder/u)
    for (const emailKey of [
      Buffer.alloc(31, 7).toString('base64'),
      Buffer.alloc(33, 7).toString('base64'),
      'not-base64',
      `${EMAIL_KEY.toString('base64')}!`,
      `${EMAIL_KEY.toString('base64').slice(0, -2)}B=`,
    ]) {
      expect(() => loadConfig(env({ EMAIL_ENCRYPTION_KEY: emailKey }))).toThrow(
        /EMAIL_ENCRYPTION_KEY must be a base64-encoded 32-byte key/u,
      )
    }
  })

  it('rejects proxy hop counts and invalid proxy entries', () => {
    expect(() => loadConfig(env({ TRUST_PROXY: '1' }))).toThrow(/proxy addresses/u)
    expect(() => loadConfig(env({ TRUST_PROXY: '1,127.0.0.1' }))).toThrow(/invalid entry/u)
  })

  it('parses and validates the IPFS gateway when the watcher is enabled', () => {
    expect(parseIpfsGateway(undefined)).toBe('https://green-cooperative-koi-991.mypinata.cloud/ipfs/')
    expect(parseIpfsGateway('  ')).toBe('https://green-cooperative-koi-991.mypinata.cloud/ipfs/')
    expect(parseIpfsGateway('https://gateway.example/ipfs///')).toBe('https://gateway.example/ipfs/')
    expect(loadConfig(env({ IPFS_GATEWAY: 'not-a-url' })).ipfsGateway).toBe('https://green-cooperative-koi-991.mypinata.cloud/ipfs/')
    const watcherEnv = {
      WATCHER_ENABLED: 'true',
      ALGOD_SERVER: 'http://algod.example',
      INDEXER_SERVER: 'http://indexer.example',
      REGISTRY_APP_ID: '1',
      VAULT_APP_ID: '2',
    }
    for (const value of ['not-a-url', 'ftp://gateway.example/ipfs', 'https://gateway.example/ipfs?x=1', 'https://gateway.example/ipfs#x']) {
      expect(() => loadConfig(env({ ...watcherEnv, IPFS_GATEWAY: value }))).toThrow(/IPFS_GATEWAY must be a valid http\(s\) URL/u)
    }
  })

  it('disables the watcher unless WATCHER_ENABLED is true', () => {
    expect(loadConfig(env()).watcher).toBeUndefined()
    expect(loadConfig(env({ WATCHER_ENABLED: 'false' })).watcher).toBeUndefined()
    expect(loadConfig(env({ WATCHER_ENABLED: '  ' })).watcher).toBeUndefined()
    expect(() => loadConfig(env({ WATCHER_ENABLED: 'yes' }))).toThrow(/WATCHER_ENABLED must be true or false/u)
  })

  it('parses watcher endpoints, app ids, and poll interval when enabled', () => {
    const config = loadConfig(
      env({
        WATCHER_ENABLED: ' TRUE ',
        ALGOD_SERVER: 'http://algod.example:4001/',
        ALGOD_PORT: '4001',
        ALGOD_TOKEN: ' algod-token ',
        INDEXER_SERVER: 'https://indexer.example',
        INDEXER_PORT: ' 8980 ',
        INDEXER_TOKEN: 'indexer-token',
        REGISTRY_APP_ID: '1002',
        VAULT_APP_ID: '1004',
        WATCHER_POLL_INTERVAL_MS: '250',
      }),
    )

    expect(config.watcher).toStrictEqual({
      pollIntervalMs: 250,
      algod: { server: 'http://algod.example:4001', port: '4001', token: 'algod-token' },
      indexer: { server: 'https://indexer.example', port: '8980', token: 'indexer-token' },
      registryAppId: 1_002n,
      vaultAppId: 1_004n,
    })
  })

  it('defaults watcher poll interval and resolves blank optional endpoint ports and tokens', () => {
    const config = loadConfig(
      env({
        WATCHER_ENABLED: 'true',
        ALGOD_SERVER: 'http://algod.example',
        ALGOD_PORT: '   ',
        ALGOD_TOKEN: '',
        INDEXER_SERVER: 'https://indexer.example',
        INDEXER_PORT: '',
        INDEXER_TOKEN: '   ',
        REGISTRY_APP_ID: '1',
        VAULT_APP_ID: '2',
      }),
    )

    expect(config.watcher).toStrictEqual({
      pollIntervalMs: 60_000,
      algod: { server: 'http://algod.example', port: '80' },
      indexer: { server: 'https://indexer.example', port: '443' },
      registryAppId: 1n,
      vaultAppId: 2n,
    })
  })

  it('keeps an explicit server port when the watcher endpoint port is blank', () => {
    const config = loadConfig(
      env({
        WATCHER_ENABLED: 'true',
        ALGOD_SERVER: 'http://algod.example:4001',
        INDEXER_SERVER: 'https://indexer.example:9443',
        REGISTRY_APP_ID: '1',
        VAULT_APP_ID: '2',
      }),
    )

    expect(config.watcher).toMatchObject({
      algod: { server: 'http://algod.example:4001', port: '4001' },
      indexer: { server: 'https://indexer.example:9443', port: '9443' },
    })
  })

  it('rejects invalid watcher settings when enabled', () => {
    const base = {
      WATCHER_ENABLED: 'true',
      ALGOD_SERVER: 'http://algod.example',
      INDEXER_SERVER: 'http://indexer.example',
      REGISTRY_APP_ID: '1',
      VAULT_APP_ID: '2',
    }
    expect(() => loadConfig(env({ ...base, ALGOD_SERVER: '' }))).toThrow(/ALGOD_SERVER is not set/u)
    expect(() => loadConfig(env({ ...base, ALGOD_SERVER: 'ftp://algod.example' }))).toThrow(/ALGOD_SERVER must be a valid http\(s\) URL/u)
    expect(() => loadConfig(env({ ...base, INDEXER_SERVER: 'not-a-url' }))).toThrow(/INDEXER_SERVER must be a valid http\(s\) URL/u)
    expect(() => loadConfig(env({ ...base, ALGOD_PORT: '0' }))).toThrow(/ALGOD_PORT must be an integer between 1 and 65535/u)
    expect(() => loadConfig(env({ ...base, INDEXER_PORT: 'abc' }))).toThrow(/INDEXER_PORT must be an integer between 1 and 65535/u)
    expect(() => loadConfig(env({ ...base, REGISTRY_APP_ID: '0' }))).toThrow(/REGISTRY_APP_ID must be a positive uint64 app id/u)
    expect(() => loadConfig(env({ ...base, VAULT_APP_ID: '18446744073709551616' }))).toThrow(
      /VAULT_APP_ID must be a positive uint64 app id/u,
    )
    expect(() => loadConfig(env({ ...base, REGISTRY_APP_ID: '' }))).toThrow(/REGISTRY_APP_ID is not set/u)
    expect(() => loadConfig(env({ ...base, WATCHER_POLL_INTERVAL_MS: '99' }))).toThrow(
      /WATCHER_POLL_INTERVAL_MS must be an integer between 100 and 300000/u,
    )
    expect(() => loadConfig(env({ ...base, DB_POOL_MAX: '1' }))).toThrow(/DB_POOL_MAX must be at least 2 when WATCHER_ENABLED=true/u)
  })
})

describe('buildStartupSummary', () => {
  it('reports runtime settings and an explicitly disabled watcher', () => {
    const config = loadConfig(env({ HOST: '0.0.0.0', PORT: '8080', LOG_LEVEL: 'debug', DB_POOL_MAX: '3' }))

    expect(buildStartupSummary(config)).toStrictEqual({
      host: '0.0.0.0',
      port: 8080,
      logLevel: 'debug',
      dbPoolMax: 3,
      watcher: { enabled: false },
    })
  })

  it('reports watcher deployment endpoints without logging credentials or keys', () => {
    const emailKey = Buffer.alloc(32, 9)
    const config = loadConfig(
      env({
        DATABASE_URL: 'postgresql://db-user:db-password@db.example:5432/kasakame',
        EMAIL_ENCRYPTION_KEY: emailKey.toString('base64'),
        PINATA_JWT: 'pinata-jwt-secret',
        WATCHER_ENABLED: 'true',
        ALGOD_SERVER: 'http://algod-user:algod-password@algod.example:4001/path',
        ALGOD_PORT: '4101',
        ALGOD_TOKEN: 'algod-token-secret',
        INDEXER_SERVER: 'https://indexer.example',
        INDEXER_TOKEN: 'indexer-token-secret',
        REGISTRY_APP_ID: '1002',
        VAULT_APP_ID: '1004',
        WATCHER_POLL_INTERVAL_MS: '250',
      }),
    )
    const summary = buildStartupSummary(config)

    expect(summary).toStrictEqual({
      host: '127.0.0.1',
      port: 3001,
      logLevel: 'info',
      dbPoolMax: 10,
      watcher: {
        enabled: true,
        pollIntervalMs: 250,
        registryAppId: '1002',
        vaultAppId: '1004',
        algod: { host: 'algod.example', port: 4101 },
        indexer: { host: 'indexer.example', port: 443 },
      },
    })

    const { lines, stream } = captureLogLines()
    createLogger('info', stream).info(summary, 'backend startup summary')
    const output = lines.join('')
    expect(output).toContain('backend startup summary')
    for (const secret of [
      'db-user',
      'db-password',
      'db.example',
      'pinata-jwt-secret',
      emailKey.toString('base64'),
      'algod-user',
      'algod-password',
      'algod-token-secret',
      'indexer-token-secret',
    ]) {
      expect(output).not.toContain(secret)
    }
  })
})

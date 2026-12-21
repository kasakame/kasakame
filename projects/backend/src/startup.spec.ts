import { describe, expect, it } from 'vitest'
import { loadConfig, loadDatabaseConfig, parseTrustProxy } from './startup.ts'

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
})

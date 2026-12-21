import { Writable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { createLogger, redactLogLine } from './log-redaction.ts'

describe('log redaction', () => {
  it('redacts sensitive headers, secret keys, and embedded credentials while keeping identifiers readable', () => {
    const lines: string[] = []
    const stream = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        lines.push(chunk.toString())
        callback()
      },
    })
    const logger = createLogger('info', stream)
    const ordinaryId = 'campaign-cover-image-identifier-20261221-01'
    const ordinaryFilename = 'campaign_cover_2026_12_21_000001_final_v001.webp'

    expect(ordinaryId).toHaveLength(43)
    logger.info(
      {
        req: { headers: { cookie: 'session=secret-cookie', authorization: 'Bearer req-auth-secret' } },
        res: { headers: { 'set-cookie': '__Host-session=set-cookie-secret; Path=/; HttpOnly' } },
        email: 'top@example.com',
        Email: 'capital@example.com',
        emailAddress: 'address@example.com',
        user_email: 'user@example.com',
        unicodeEmail: 'josé@example.com',
        apostropheEmail: "o'brien@example.com",
        contact: { email: 'nested@example.com' },
        deep: { nested: { email: 'deep@example.com', dbPassword: 'db-password-secret', apiSecret: 'api-secret-value' } },
        contacts: [{ email: 'array@example.com', pinataJwt: 'pinata-jwt-secret' }],
        verification_token: 'verify-secret',
        verificationToken: 'verify-camel-secret',
        'verification-token': 'hyphen-token',
        nested: { token: 'nested-token-secret', authorization: 'Bearer nested-auth-secret', sessionCookie: 'nested-cookie-secret' },
        reason: 'contact message@example.com token=url-token&x=1 __Host-session=embedded-session-secret Bearer embedded-bearer-secret',
        requestId: ordinaryId,
        filename: ordinaryFilename,
        empty: null,
        label: 'public',
        count: 1,
      },
      `sensitive log token=message-token authorization: Bearer msg-bearer-secret and ${ordinaryId}`,
    )
    const child = logger.child({
      email: 'child@example.com',
      contact: { email: 'child-nested@example.com' },
      verification_token: 'child-verify-secret',
      nested: { token: 'child-nested-token-secret', secret: 'child-secret-value', jwt: 'child-jwt-value' },
    })
    child.info({ contacts: [{ email: 'grandchild@example.com', password: 'grandchild-password' }] }, 'child log')
    child.setBindings({ email: 'set-bindings@example.com', token: 'set-bindings-token' })
    child.child({ verificationToken: 'grandchild-token' }).info('nested child log')

    const output = lines.join('')
    expect(output.endsWith('\n')).toBe(true)
    expect(output.split('\n')).toHaveLength(4)
    expect(JSON.parse(lines[0] ?? '{}')).toMatchObject({
      req: { headers: { cookie: '[Redacted]', authorization: '[Redacted]' } },
      res: { headers: { 'set-cookie': '[Redacted]' } },
      requestId: ordinaryId,
      filename: ordinaryFilename,
    })
    for (const secret of [
      'secret-cookie',
      'req-auth-secret',
      'set-cookie-secret',
      '@example.com',
      'db-password-secret',
      'api-secret-value',
      'pinata-jwt-secret',
      'verify-secret',
      'verify-camel-secret',
      'hyphen-token',
      'nested-token-secret',
      'nested-auth-secret',
      'nested-cookie-secret',
      'url-token',
      'embedded-session-secret',
      'embedded-bearer-secret',
      'message-token',
      'msg-bearer-secret',
      'child-verify-secret',
      'child-nested-token-secret',
      'child-secret-value',
      'child-jwt-value',
      'grandchild-password',
      'set-bindings-token',
      'grandchild-token',
    ]) {
      expect(output).not.toContain(secret)
    }
    expect(output).toContain(ordinaryId)
    expect(output).toContain(ordinaryFilename)
    expect(output).toContain('[Redacted]')
    expect(output).toContain('public')
  })

  it('keeps non-object, non-JSON, and line endings intact while redacting plain text', () => {
    expect(redactLogLine('[]')).toBe('[]')
    expect(redactLogLine('"text"')).toBe('"text"')
    expect(redactLogLine('"a@b.com"\n')).toBe('"[Redacted]"\n')
    expect(redactLogLine('[]\r\n')).toBe('[]\r\n')
    expect(redactLogLine('not-json\n')).toBe('not-json\n')
    expect(redactLogLine('plain a@b.com token=secret\n')).toBe('plain [Redacted] token=[Redacted]\n')
    expect(redactLogLine('error: token=abc\n')).toBe('error: token=[Redacted]\n')
    expect(redactLogLine('reason=token=abc\n')).toBe('reason=token=[Redacted]\n')
    expect(redactLogLine('details={"verification_token":"abc"}\n')).toBe('details={"verification_token":[Redacted]}\n')
    expect(redactLogLine('authorization: Bearer my-jwt-secret\n')).toBe('authorization: [Redacted]\n')
    expect(redactLogLine('upstream failed: Bearer my-jwt-secret\n')).toBe('upstream failed: Bearer [Redacted]\n')
    expect(redactLogLine('upstream failed: Bearer "quoted-jwt"\n')).toBe('upstream failed: Bearer [Redacted]\n')
    expect(redactLogLine('cookie header session=abc123; Path=/\n')).toBe('cookie header session=[Redacted]; Path=/\n')
    expect(redactLogLine('cookie header session="quoted-session"\n')).toBe('cookie header session=[Redacted]\n')
    expect(redactLogLine('{"email":"line@example.com"}\n')).toBe('{"email":"[Redacted]"}\n')
    expect(redactLogLine('{"msg":"josé@example.com and o\'brien@example.com"}\n')).toBe('{"msg":"[Redacted] and [Redacted]"}\n')
  })
})

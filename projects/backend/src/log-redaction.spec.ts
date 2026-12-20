import { Writable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { createLogger, redactLogLine } from './log-redaction.ts'

describe('log redaction', () => {
  it('redacts cookies, emails, and tokens from log objects and child bindings', () => {
    const lines: string[] = []
    const stream = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        lines.push(chunk.toString())
        callback()
      },
    })
    const logger = createLogger('info', stream)
    const rawSessionToken = 'A'.repeat(43)
    const rawNonce = '0123456789abcdef0123456789abcdef'

    logger.info(
      {
        req: { headers: { cookie: 'session=secret-cookie' } },
        email: 'top@example.com',
        Email: 'capital@example.com',
        emailAddress: 'address@example.com',
        user_email: 'user@example.com',
        unicodeEmail: 'josé@example.com',
        apostropheEmail: "o'brien@example.com",
        contact: { email: 'nested@example.com' },
        deep: { nested: { email: 'deep@example.com' } },
        contacts: [{ email: 'array@example.com' }],
        verification_token: 'verify-secret',
        verificationToken: 'verify-camel-secret',
        'verification-token': 'hyphen-token',
        nested: { token: 'nested-token-secret' },
        nonce: 'field-nonce',
        password: 'field-password',
        reason: `contact message@example.com token=url-token&x=1 ${rawSessionToken} ${rawNonce}`,
        empty: null,
        label: 'public',
        count: 1,
      },
      'sensitive log token=message-token and contact message@example.com',
    )
    const child = logger.child({
      email: 'child@example.com',
      contact: { email: 'child-nested@example.com' },
      verification_token: 'child-verify-secret',
      nested: { token: 'child-nested-token-secret' },
    })
    child.info({ contacts: [{ email: 'grandchild@example.com' }] }, 'child log')
    child.setBindings({ email: 'set-bindings@example.com', token: 'set-bindings-token' })
    child.child({ verificationToken: 'grandchild-token' }).info('nested child log')

    const output = lines.join('')
    expect(output.endsWith('\n')).toBe(true)
    expect(output.split('\n')).toHaveLength(4)
    expect(output).not.toContain('secret-cookie')
    expect(output).not.toContain('@example.com')
    expect(output).not.toContain('verify-secret')
    expect(output).not.toContain('verify-camel-secret')
    expect(output).not.toContain('hyphen-token')
    expect(output).not.toContain('nested-token-secret')
    expect(output).not.toContain('field-nonce')
    expect(output).not.toContain('field-password')
    expect(output).not.toContain('url-token')
    expect(output).not.toContain('message-token')
    expect(output).not.toContain(rawSessionToken)
    expect(output).not.toContain(rawNonce)
    expect(output).not.toContain('child-verify-secret')
    expect(output).not.toContain('child-nested-token-secret')
    expect(output).not.toContain('set-bindings-token')
    expect(output).not.toContain('grandchild-token')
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
    expect(redactLogLine('{"email":"line@example.com"}\n')).toBe('{"email":"[Redacted]"}\n')
    expect(redactLogLine('{"msg":"josé@example.com and o\'brien@example.com"}\n')).toBe('{"msg":"[Redacted] and [Redacted]"}\n')
    expect(redactLogLine('{"msg":"Authorization: Bearer abc.def"}\n')).toBe('{"msg":"Authorization: [Redacted] [Redacted]"}\n')
  })
})

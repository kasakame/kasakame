/* eslint-disable @typescript-eslint/no-unsafe-type-assertion, no-restricted-syntax -- request/reply test doubles */
import type { FastifyReply, FastifyRequest } from 'fastify'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createIpRateLimitHook, ipKey, UPLOAD_RATE_MESSAGE } from './rate-limit.ts'

function request(ip: string): FastifyRequest {
  return { ip } as unknown as FastifyRequest
}

function replyStub(): { reply: FastifyReply; send: (body: unknown) => void } {
  const code = vi.fn<(status: number) => FastifyReply>()
  const send = vi.fn<(body: unknown) => void>()
  const reply = { code, send } as unknown as FastifyReply
  code.mockReturnValue(reply)
  return { reply, send }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('ipKey', () => {
  it('keeps IPv4 and mapped IPv4 addresses', () => {
    expect(ipKey('203.0.113.7')).toBe('203.0.113.7')
    expect(ipKey('::ffff:203.0.113.7')).toBe('203.0.113.7')
  })

  it('collapses IPv6 to the /64 prefix', () => {
    expect(ipKey('2001:db8:1:2:3:4:5:6')).toBe('2001:0db8:0001:0002')
    expect(ipKey('2001:db8:1:2::9')).toBe('2001:0db8:0001:0002')
    expect(ipKey('2001:db8::')).toBe('2001:0db8:0000:0000')
    expect(ipKey('::1')).toBe('0000:0000:0000:0000')
  })
})

describe('createIpRateLimitHook', () => {
  it('limits one IPv4 client', async () => {
    const hook = createIpRateLimitHook({ max: 1, timeWindow: 60_000 }, UPLOAD_RATE_MESSAGE)
    const first = replyStub()
    await hook(request('203.0.113.7'), first.reply)
    const second = replyStub()
    await hook(request('203.0.113.7'), second.reply)

    expect(first.send).not.toHaveBeenCalled()
    expect(second.send).toHaveBeenCalledWith({
      statusCode: 429,
      error: 'Too Many Requests',
      message: 'Too many uploads. Wait a minute and try again.',
    })
  })

  it('shares the IPv6 /64 bucket', async () => {
    const hook = createIpRateLimitHook({ max: 1, timeWindow: 60_000 }, UPLOAD_RATE_MESSAGE)
    await hook(request('2001:db8:1:2:3:4:5:6'), replyStub().reply)
    const second = replyStub()
    await hook(request('2001:db8:1:2:9:9:9:9'), second.reply)

    expect(second.send).toHaveBeenCalled()
  })

  it('keeps different /64 buckets separate', async () => {
    const hook = createIpRateLimitHook({ max: 1, timeWindow: 60_000 }, UPLOAD_RATE_MESSAGE)
    await hook(request('2001:db8:1:2::1'), replyStub().reply)
    const second = replyStub()
    await hook(request('2001:db8:1:3::1'), second.reply)

    expect(second.send).not.toHaveBeenCalled()
  })

  it('resets after the window', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const hook = createIpRateLimitHook({ max: 1, timeWindow: 60_000 }, UPLOAD_RATE_MESSAGE)
    await hook(request('203.0.113.7'), replyStub().reply)
    vi.setSystemTime(Date.now() + 61_000)
    const reset = replyStub()
    await hook(request('203.0.113.7'), reset.reply)

    expect(reset.send).not.toHaveBeenCalled()
  })

  it('evicts the oldest window when full', async () => {
    const hook = createIpRateLimitHook({ max: 1, timeWindow: 60_000 }, UPLOAD_RATE_MESSAGE, 1)
    await hook(request('1.1.1.1'), replyStub().reply)
    await hook(request('2.2.2.2'), replyStub().reply)
    const evicted = replyStub()
    await hook(request('1.1.1.1'), evicted.reply)

    expect(evicted.send).not.toHaveBeenCalled()
  })
})

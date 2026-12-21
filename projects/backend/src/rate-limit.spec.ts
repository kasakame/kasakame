/* eslint-disable @typescript-eslint/no-unsafe-type-assertion, no-restricted-syntax -- request/reply test doubles */
import type { FastifyReply, FastifyRequest } from 'fastify'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createIpRateLimitHook, ipKey, secondsUntilUtcMidnight, UPLOAD_RATE_MESSAGE } from './rate-limit.ts'

function request(ip: string): FastifyRequest {
  return { ip } as unknown as FastifyRequest
}

function replyStub(): {
  reply: FastifyReply
  header: ReturnType<typeof vi.fn<(name: string, value: string) => FastifyReply>>
} {
  const header = vi.fn<(name: string, value: string) => FastifyReply>()
  const reply = { header } as unknown as FastifyReply
  header.mockReturnValue(reply)
  return { reply, header }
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

  it('normalizes uppercase, expanded, mapped, zone, port, and malformed addresses', () => {
    expect(ipKey('2001:DB8:1:2:3:4:5:6')).toBe('2001:0db8:0001:0002')
    expect(ipKey('::FFFF:203.0.113.7')).toBe('203.0.113.7')
    expect(ipKey('0:0:0:0:0:ffff:cb00:7107')).toBe('203.0.113.7')
    expect(ipKey('fe80::1%eth0')).toBe('fe80:0000:0000:0000')
    expect(ipKey('203.0.113.7:12345')).toBe('203.0.113.7')
    expect(ipKey('[2001:db8:1:2::9]:443')).toBe('2001:0db8:0001:0002')
    expect(ipKey('[2001:db8:1:2::9]')).toBe('2001:0db8:0001:0002')
    expect(ipKey('[2001:db8::1]garbage')).toBe('[2001:db8::1]garbage')
    expect(ipKey('2001:db8::1:99999')).toBe('2001:db8::1:99999')
    expect(ipKey('127.0.0.1:abc')).toBe('127.0.0.1:abc')
    expect(ipKey('not-an-ip')).toBe('not-an-ip')
    expect(ipKey('not-an-ip:123')).toBe('not-an-ip:123')
    expect(ipKey('not-an-ip:abc')).toBe('not-an-ip:abc')
    expect(ipKey('[broken')).toBe('[broken')
  })
})

describe('createIpRateLimitHook', () => {
  it('limits one IPv4 client', async () => {
    const hook = createIpRateLimitHook({ max: 1, timeWindow: 60_000 }, UPLOAD_RATE_MESSAGE)
    const first = replyStub()
    await hook(request('203.0.113.7'), first.reply)
    const second = replyStub()

    await expect(hook(request('203.0.113.7'), second.reply)).rejects.toThrow(UPLOAD_RATE_MESSAGE)
    expect(first.header).toHaveBeenCalledWith('x-ratelimit-limit', '1')
    expect(first.header).toHaveBeenCalledWith('x-ratelimit-remaining', '0')
    expect(first.header).toHaveBeenCalledWith('x-ratelimit-reset', '60')
    expect(first.header.mock.calls.some(([name]) => name === 'retry-after')).toBe(false)
    expect(second.header).toHaveBeenCalledWith('x-ratelimit-limit', '1')
    expect(second.header).toHaveBeenCalledWith('x-ratelimit-remaining', '0')
    expect(second.header).toHaveBeenCalledWith('x-ratelimit-reset', '60')
    expect(second.header).toHaveBeenCalledWith('retry-after', '60')
  })

  it('shares the IPv6 /64 bucket', async () => {
    const hook = createIpRateLimitHook({ max: 1, timeWindow: 60_000 }, UPLOAD_RATE_MESSAGE)
    await hook(request('2001:db8:1:2:3:4:5:6'), replyStub().reply)

    await expect(hook(request('2001:db8:1:2:9:9:9:9'), replyStub().reply)).rejects.toThrow(UPLOAD_RATE_MESSAGE)
  })

  it('keeps different /64 buckets separate', async () => {
    const hook = createIpRateLimitHook({ max: 1, timeWindow: 60_000 }, UPLOAD_RATE_MESSAGE)
    await hook(request('2001:db8:1:2::1'), replyStub().reply)

    await expect(hook(request('2001:db8:1:3::1'), replyStub().reply)).resolves.toBeUndefined()
  })

  it('resets after the window', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const hook = createIpRateLimitHook({ max: 1, timeWindow: 60_000 }, UPLOAD_RATE_MESSAGE)
    await hook(request('203.0.113.7'), replyStub().reply)
    vi.setSystemTime(Date.now() + 61_000)

    await expect(hook(request('203.0.113.7'), replyStub().reply)).resolves.toBeUndefined()
  })

  it('evicts the oldest window when full', async () => {
    const hook = createIpRateLimitHook({ max: 1, timeWindow: 60_000 }, UPLOAD_RATE_MESSAGE, 1)
    await hook(request('1.1.1.1'), replyStub().reply)
    await hook(request('2.2.2.2'), replyStub().reply)

    await expect(hook(request('1.1.1.1'), replyStub().reply)).resolves.toBeUndefined()
  })

  it('refreshes an expired key at capacity without evicting active keys', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const start = Date.now()
    const hook = createIpRateLimitHook({ max: 1, timeWindow: 60_000 }, UPLOAD_RATE_MESSAGE, 3)
    await hook(request('1.1.1.1'), replyStub().reply)
    vi.setSystemTime(start + 10_000)
    await hook(request('2.2.2.2'), replyStub().reply)
    vi.setSystemTime(start + 61_000)
    await hook(request('1.1.1.1'), replyStub().reply)
    vi.setSystemTime(start + 62_000)
    await hook(request('3.3.3.3'), replyStub().reply)
    vi.setSystemTime(start + 71_000)
    await hook(request('2.2.2.2'), replyStub().reply)
    await expect(hook(request('1.1.1.1'), replyStub().reply)).rejects.toThrow(UPLOAD_RATE_MESSAGE)

    vi.setSystemTime(start + 72_000)
    await hook(request('4.4.4.4'), replyStub().reply)
    await expect(hook(request('1.1.1.1'), replyStub().reply)).resolves.toBeUndefined()
  })
})

describe('secondsUntilUtcMidnight', () => {
  it('returns whole seconds until the next UTC midnight reset', () => {
    expect(secondsUntilUtcMidnight(Date.UTC(2026, 5, 1, 0, 0, 0, 0))).toBe(86_400)
    expect(secondsUntilUtcMidnight(Date.UTC(2026, 5, 1, 12, 0, 0, 0))).toBe(43_200)
    expect(secondsUntilUtcMidnight(Date.UTC(2026, 5, 1, 23, 59, 59, 1))).toBe(1)
    expect(secondsUntilUtcMidnight(Date.UTC(2026, 5, 1, 23, 59, 58, 500))).toBe(2)
    const live = secondsUntilUtcMidnight()
    expect(live).toBeGreaterThanOrEqual(1)
    expect(live).toBeLessThanOrEqual(86_400)
  })
})

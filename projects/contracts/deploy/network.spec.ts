import { describe, expect, it } from 'vitest'
import { isLocalNetServer } from './network'

describe('isLocalNetServer', () => {
  it('accepts an unset or empty server', () => {
    expect(isLocalNetServer(undefined)).toBe(true)
    expect(isLocalNetServer('')).toBe(true)
  })

  it('accepts localhost and 127.0.0.1 hostnames', () => {
    expect(isLocalNetServer('http://localhost:4001')).toBe(true)
    expect(isLocalNetServer('http://127.0.0.1:4001')).toBe(true)
  })

  it('accepts schemeless localhost and 127.0.0.1 values', () => {
    expect(isLocalNetServer('localhost:4001')).toBe(true)
    expect(isLocalNetServer('127.0.0.1:4001')).toBe(true)
  })

  it('rejects a shared-network host', () => {
    expect(isLocalNetServer('https://testnet-api.algonode.cloud')).toBe(false)
  })

  it('rejects an unparseable server URL', () => {
    expect(isLocalNetServer('not a url')).toBe(false)
  })
})

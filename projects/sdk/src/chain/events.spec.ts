import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { OperationEvent } from './events.js'
import {
  OPERATIONS,
  PROOF_RETRY_EVENTS,
  READ_FAILED,
  READ_SKIP_EVENTS,
  READ_SUCCESS,
  WRITE_FAILED,
  WRITE_REQUESTED,
  WRITE_SKIPPED,
  WRITE_SUCCESS,
  failureEventFor,
} from './events.js'

const DOCS = readFileSync(new URL('../../../../docs/sdk.md', import.meta.url), 'utf8')

function events(): string[] {
  return Object.values(OPERATIONS).flatMap((entry) => {
    const event: OperationEvent = entry
    const names = [event.request, event.success, event.failure, event.retry]
    if (event.skip !== undefined) names.push(event.skip.event)
    return names.filter((name): name is string => name !== undefined)
  })
}

function writesTable(): Map<string, string[]> {
  const section = DOCS.split('#### Writes and deployment\n\n| SDK call')[1]?.split('#### Detail events')[0]
  assert(section !== undefined, 'docs/sdk.md has no writes table')
  const table = new Map<string, string[]>()
  for (const line of section.split('\n')) {
    if (!line.startsWith('| `')) continue
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim())
    const [name] = cells
    assert(name !== undefined, 'writes table row is empty')
    table.set(name.replaceAll('`', ''), cells)
  }
  return table
}

describe('OPERATIONS', () => {
  it('covers every operation once', () => {
    expect(Object.keys(OPERATIONS)).toHaveLength(25)
  })

  it('uses a unique event name for every phase', () => {
    const names = events()
    expect(new Set(names).size).toBe(names.length)
  })

  it('gives every operation one failure event', () => {
    const failures = Object.values(OPERATIONS).map((event) => event.failure)
    expect(failures).toHaveLength(25)
    expect(new Set(failures).size).toBe(25)
  })

  it('declares a skip event only on operations that skip', () => {
    const skips = Object.entries(OPERATIONS)
      .filter(([, event]) => 'skip' in event)
      .map(([operation]) => operation)
      .sort()
    expect(skips).toStrictEqual([
      'fetchCampaign',
      'fetchCampaignHeader',
      'fetchVaultBox',
      'isRegistered',
      'registerCampaign',
      'verifyDeployment',
    ])
    expect(Object.keys(WRITE_SKIPPED).sort()).toStrictEqual(['registerCampaign'])
    expect(Object.keys(READ_SKIP_EVENTS).sort()).toStrictEqual([
      'fetchCampaign',
      'fetchCampaignHeader',
      'fetchVaultBox',
      'isRegistered',
      'verifyDeployment',
    ])
    expect(READ_SKIP_EVENTS.fetchVaultBox?.reason).toBe(false)
    expect(READ_SKIP_EVENTS.verifyDeployment?.reason).toBe(true)
  })

  it('derives the phase maps from the table', () => {
    expect(Object.keys(WRITE_REQUESTED)).toHaveLength(10)
    expect(Object.keys(WRITE_SUCCESS)).toHaveLength(10)
    expect(Object.keys(WRITE_FAILED)).toHaveLength(10)
    expect(Object.keys(READ_SUCCESS)).toHaveLength(15)
    expect(Object.keys(READ_FAILED)).toHaveLength(15)
    expect(Object.keys(PROOF_RETRY_EVENTS).sort()).toStrictEqual(['cancelPledge', 'pledge', 'refund'])
    expect(WRITE_REQUESTED.pledge).toBe('pledge.requested')
    expect(READ_SUCCESS.fetchCampaign).toBe('campaign.read')
    expect(failureEventFor('fetchCampaign')).toBe('campaign.read.failed')
    expect(failureEventFor('pledge')).toBe('pledge.failed')
  })

  it('keeps the deployment check out of the write maps', () => {
    expect(WRITE_SUCCESS).not.toHaveProperty('verifyDeployment')
    expect(WRITE_FAILED).not.toHaveProperty('verifyDeployment')
    expect(WRITE_SKIPPED).not.toHaveProperty('verifyDeployment')
    expect(READ_SUCCESS.verifyDeployment).toBe('deployment.verified')
    expect(READ_FAILED.verifyDeployment).toBe('deployment.failed')
    expect(READ_SKIP_EVENTS.verifyDeployment?.event).toBe('deployment.skipped')
    expect(failureEventFor('verifyDeployment')).toBe('deployment.failed')
  })
})

describe('docs/sdk.md', () => {
  it('lists every registry event', () => {
    for (const name of events()) expect(DOCS).toContain(`\`${name}\``)
  })

  it('matches the writes table', () => {
    const table = writesTable()
    for (const [operation, event] of Object.entries(OPERATIONS)) {
      if (event.kind === 'read') continue
      const row = table.get(operation)
      assert(row !== undefined, `docs/sdk.md writes table is missing ${operation}`)
      const [, requested, success, failed, skipped] = row
      expect(requested).toBe('request' in event ? `\`${event.request}\`` : '—')
      expect(success).toContain(event.success)
      expect(failed).toContain(event.failure)
      expect(skipped).toBe('skip' in event ? `\`${event.skip.event}\`` : '—')
    }
  })
})

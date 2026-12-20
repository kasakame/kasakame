import { afterEach, describe, expect, it } from 'vitest'
import { keypair, testPool } from '../test-fixtures.ts'
import { hideCampaign, listHiddenCampaigns, reportCampaign, unhideCampaign } from './store.ts'

describe('moderation store', () => {
  afterEach(async () => {
    await testPool().query('DELETE FROM hidden_campaigns')
    await testPool().query('DELETE FROM campaign_reports')
  })

  it('hides campaigns idempotently and lists them in numeric order', async () => {
    await hideCampaign('42', testPool())
    await hideCampaign('7', testPool())
    await hideCampaign('42', testPool())

    expect(await listHiddenCampaigns(testPool())).toStrictEqual(['7', '42'])
    const { rows } = await testPool().query<{ app_id: string }>('SELECT app_id FROM hidden_campaigns')
    expect(rows).toHaveLength(2)
  })

  it('rejects malformed app ids before writing', async () => {
    for (const appId of ['0', '0012', 'abc', '18446744073709551616', '100000000000000000000']) {
      await expect(hideCampaign(appId, testPool())).rejects.toThrow(`invalid campaign app id: ${appId}`)
      await expect(unhideCampaign(appId, testPool())).rejects.toThrow(`invalid campaign app id: ${appId}`)
    }

    expect(await listHiddenCampaigns(testPool())).toStrictEqual([])
  })

  it('unhides a campaign and ignores unknown ids', async () => {
    await hideCampaign('18446744073709551615', testPool())
    await unhideCampaign('18446744073709551615', testPool())
    await unhideCampaign('18446744073709551615', testPool())

    expect(await listHiddenCampaigns(testPool())).toStrictEqual([])
  })

  it('stores reports and updates duplicates for the same reporter and campaign', async () => {
    const pool = testPool()
    const first = keypair().address
    const second = keypair().address

    await reportCampaign(first, { appId: '42', reason: 'spam', note: 'fake giveaway' }, pool)
    await reportCampaign(second, { appId: '42', reason: 'abuse' }, pool)
    await reportCampaign(first, { appId: '42', reason: 'scam', note: '' }, pool)

    const firstRows = await pool.query('SELECT app_id, reporter, reason, note FROM campaign_reports WHERE reporter = $1 ORDER BY app_id', [
      first,
    ])
    const secondRows = await pool.query('SELECT app_id, reporter, reason, note FROM campaign_reports WHERE reporter = $1 ORDER BY app_id', [
      second,
    ])
    const { rowCount } = await pool.query('SELECT 1 FROM campaign_reports')

    expect(firstRows.rows).toStrictEqual([{ app_id: '42', reporter: first, reason: 'scam', note: null }])
    expect(secondRows.rows).toStrictEqual([{ app_id: '42', reporter: second, reason: 'abuse', note: null }])
    expect(rowCount).toBe(2)
  })

  it('rejects malformed report app ids before writing', async () => {
    for (const appId of ['0', '0012', 'abc', '18446744073709551616', '100000000000000000000']) {
      await expect(reportCampaign('reporter', { appId, reason: 'spam' }, testPool())).rejects.toThrow(`invalid campaign app id: ${appId}`)
    }

    const { rowCount } = await testPool().query('SELECT 1 FROM campaign_reports')
    expect(rowCount).toBe(0)
  })
})

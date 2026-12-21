import { afterEach, describe, expect, it } from 'vitest'
import { keypair, testPool } from '../test-fixtures.ts'
import { hideCampaign, listHiddenCampaigns, MAX_DAILY_REPORTS_PER_WALLET, reportCampaign, unhideCampaign } from './store.ts'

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

  it('caps distinct new reports per wallet per UTC day while allowing updates and next-day reports', async () => {
    const pool = testPool()
    const reporter = keypair().address
    const other = keypair().address

    const concurrent = await Promise.all(
      Array.from({ length: MAX_DAILY_REPORTS_PER_WALLET + 5 }, (_, index) =>
        reportCampaign(reporter, { appId: String(index + 1), reason: 'spam' }, pool),
      ),
    )
    expect(concurrent.filter(Boolean)).toHaveLength(MAX_DAILY_REPORTS_PER_WALLET)
    expect(concurrent.filter((stored) => !stored)).toHaveLength(5)
    expect((await pool.query('SELECT 1 FROM campaign_reports WHERE reporter = $1', [reporter])).rowCount).toBe(MAX_DAILY_REPORTS_PER_WALLET)

    // Updating an existing report at the cap still succeeds, and another wallet has its own cap.
    const existing = await pool.query<{ app_id: string }>('SELECT app_id FROM campaign_reports WHERE reporter = $1 LIMIT 1', [reporter])
    const existingAppId = existing.rows[0]?.app_id ?? '1'
    expect(await reportCampaign(reporter, { appId: existingAppId, reason: 'scam', note: 'updated' }, pool)).toBe(true)
    expect(await reportCampaign(other, { appId: '999', reason: 'abuse' }, pool)).toBe(true)

    // Aging one report into yesterday frees one slot for today.
    await pool.query(
      "UPDATE campaign_reports SET created_at = (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') - interval '1 second' WHERE reporter = $1 AND app_id = $2",
      [reporter, existingAppId],
    )
    expect(await reportCampaign(reporter, { appId: '1000', reason: 'other' }, pool)).toBe(true)
    expect(await reportCampaign(reporter, { appId: '1001', reason: 'other' }, pool)).toBe(false)
  })
})

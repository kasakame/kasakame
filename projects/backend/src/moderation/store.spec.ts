import { afterEach, describe, expect, it } from 'vitest'
import { testPool } from '../test-fixtures.ts'
import { hideCampaign, listHiddenCampaigns, unhideCampaign } from './store.ts'

describe('moderation store', () => {
  afterEach(async () => {
    await testPool().query('DELETE FROM hidden_campaigns')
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
})

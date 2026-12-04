/**
 * Frontend SDK proof facade: claim-tree proof building (pure math plus indexer replay) lives in `@kasakame/sdk`.
 */

export { fetchMyLeaves, fetchPledges, fetchSpends, loadTree } from '@kasakame/sdk'
export type { BackerLeaf, PledgeEvent, PledgeRecord, SpendEvent, SpendOptions, TreeState } from '@kasakame/sdk'

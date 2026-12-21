import type { Pool, PoolClient } from 'pg'
import type { CampaignCid } from './metadata.ts'

const CATALOG_CHECKPOINT = 'catalog'
const SYNC_BATCH_LIMIT = 100
const WATCHER_LOCK_KEY = 'kasakame_catalog_watcher'
const CATALOG_ROW_COLUMNS = `app_id, creator, title, status, outcome, metadata_uri, metadata_fetched_at,
  description, category, image, goal::text AS goal, hard_cap::text AS hard_cap, starts_at::text AS starts_at,
  deadline::text AS deadline, raised::text AS raised, backer_count`

/** Catalog lifecycle status stored in `campaign_catalog`. */
type CatalogStatus = 'live' | 'ended' | 'deleted'

/** Catalog outcome stored in `campaign_catalog`. */
type CatalogOutcome = 'funded' | 'failed' | 'aborted' | 'claimed'

/** Structured catalog event type stored in `catalog_events`. */
type CatalogEventType =
  'created' | 'pledged' | 'cancelled' | 'aborted' | 'claimed' | 'refunded' | 'deleted' | 'funded' | 'failed' | 'claimable'

/** Existing catalog row fields needed to decide metadata reuse, transition events, and missing-history deletes. */
interface ExistingCatalogRow {
  appId: string
  creator: string
  title: string
  status: CatalogStatus
  outcome: CatalogOutcome | null
  metadataUri: string
  metadataFetchedAt: Date | null
  description: string | null
  category: string | null
  image: string | null
  goal: bigint
  hardCap: bigint | null
  startsAt: bigint | null
  deadline: bigint
  raised: bigint
  backerCount: number
}

/** Complete catalog row produced by one chain snapshot. */
interface CatalogSyncRow {
  appId: string
  creator: string
  title: string
  metadataUri: string
  description: string | null
  category: string | null
  image: string | null
  goal: bigint
  hardCap: bigint | null
  startsAt: bigint | null
  deadline: bigint
  status: CatalogStatus
  outcome: CatalogOutcome | null
  raised: bigint
  backerCount: number
  metadataFetchedAt: Date | null
}

/** One structured event to insert into `catalog_events`. */
interface CatalogEventInput {
  key: string
  appId: string
  type: CatalogEventType
  payload: Record<string, string>
}

interface CatalogRow {
  app_id: string
  creator: string
  title: string
  status: CatalogStatus
  outcome: CatalogOutcome | null
  metadata_uri: string
  metadata_fetched_at: Date | null
  description: string | null
  category: string | null
  image: string | null
  goal: string
  hard_cap: string | null
  starts_at: string | null
  deadline: string
  raised: string
  backer_count: number
}

function mapExistingRow(row: CatalogRow): ExistingCatalogRow {
  return {
    appId: row.app_id,
    creator: row.creator,
    title: row.title,
    status: row.status,
    outcome: row.outcome,
    metadataUri: row.metadata_uri,
    metadataFetchedAt: row.metadata_fetched_at,
    description: row.description,
    category: row.category,
    image: row.image,
    goal: BigInt(row.goal),
    hardCap: row.hard_cap === null ? null : BigInt(row.hard_cap),
    startsAt: row.starts_at === null ? null : BigInt(row.starts_at),
    deadline: BigInt(row.deadline),
    raised: BigInt(row.raised),
    backerCount: row.backer_count,
  }
}

/**
 * Read the watcher checkpoint round.
 *
 * @param pool Postgres pool.
 * @returns Last processed round, or null before the first bootstrap.
 */
async function getCheckpoint(pool: Pool): Promise<bigint | null> {
  const { rows } = await pool.query<{ last_round: string }>(
    'SELECT last_round::text AS last_round FROM catalog_watcher_checkpoints WHERE name = $1',
    [CATALOG_CHECKPOINT],
  )
  const [row] = rows
  return row === undefined ? null : BigInt(row.last_round)
}

/**
 * Run one watcher step under a session advisory lock so concurrent processes never race the checkpoint.
 *
 * @param pool Postgres pool.
 * @param run Step callback.
 * @returns The step result, or undefined when another process holds the lock.
 */
async function withWatcherLock<T>(pool: Pool, run: () => Promise<T>): Promise<T | undefined> {
  const client = await pool.connect()
  let locked = false
  let destroy = false
  try {
    const { rows } = await client.query<{ locked: boolean }>('SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked', [
      WATCHER_LOCK_KEY,
    ])
    locked = rows[0]?.locked === true
    if (!locked) return undefined
    return await run()
  } catch (error) {
    if (!locked) destroy = true
    throw error
  } finally {
    if (destroy) {
      client.release(true)
    } else if (locked) {
      try {
        await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [WATCHER_LOCK_KEY])
        client.release()
      } catch {
        // Destroy the connection so the session advisory lock is released.
        client.release(true)
      }
    } else {
      client.release()
    }
  }
}

/**
 * Load existing catalog rows for a set of app IDs.
 *
 * @param pool Postgres pool.
 * @param appIds Decimal campaign app IDs.
 * @returns Existing rows keyed by app ID.
 */
async function loadCatalogRows(pool: Pool, appIds: readonly string[]): Promise<Map<string, ExistingCatalogRow>> {
  if (appIds.length === 0) return new Map()
  const { rows } = await pool.query<CatalogRow>(`SELECT ${CATALOG_ROW_COLUMNS} FROM campaign_catalog WHERE app_id = ANY($1::text[])`, [
    appIds,
  ])
  return new Map(rows.map((row) => [row.app_id, mapExistingRow(row)]))
}

/**
 * Load live campaigns for deadline and reconciliation refreshes plus campaigns whose metadata fetch is still pending.
 *
 * @param pool Postgres pool.
 * @param chainTimestamp Current chain timestamp in seconds.
 * @param limit Maximum rows per category.
 * @returns Catalog rows needing a refresh.
 */
async function loadCampaignsNeedingRefresh(pool: Pool, chainTimestamp: bigint, limit = SYNC_BATCH_LIMIT): Promise<ExistingCatalogRow[]> {
  const { rows } = await pool.query<CatalogRow>(
    `SELECT ${CATALOG_ROW_COLUMNS}
     FROM campaign_catalog
     WHERE app_id IN (
       (SELECT app_id FROM campaign_catalog
        WHERE status = 'live'
        ORDER BY (deadline <= $1::bigint) DESC, updated_at ASC, length(app_id), app_id
        LIMIT $2)
       UNION
       (SELECT app_id FROM campaign_catalog
        WHERE metadata_uri LIKE 'ipfs://%' AND metadata_fetched_at IS NULL
        ORDER BY updated_at ASC, length(app_id), app_id
        LIMIT $2)
     )`,
    [chainTimestamp.toString(), limit],
  )
  return rows.map(mapExistingRow)
}

/**
 * Upsert one catalog campaign row.
 *
 * @param client Transaction client.
 * @param row Snapshot row.
 */
async function upsertCatalogRow(client: PoolClient, row: CatalogSyncRow): Promise<void> {
  await client.query(
    `INSERT INTO campaign_catalog
       (app_id, creator, title, metadata_uri, description, category, image, goal, hard_cap, starts_at, deadline, status, outcome, raised, backer_count, metadata_fetched_at, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::bigint, $9::bigint, $10::bigint, $11::bigint, $12, $13, $14::bigint, $15, $16, now(), now())
     ON CONFLICT (app_id) DO UPDATE SET
       creator = EXCLUDED.creator,
       title = EXCLUDED.title,
       metadata_uri = EXCLUDED.metadata_uri,
       description = EXCLUDED.description,
       category = EXCLUDED.category,
       image = EXCLUDED.image,
       goal = EXCLUDED.goal,
       hard_cap = EXCLUDED.hard_cap,
       starts_at = EXCLUDED.starts_at,
       deadline = EXCLUDED.deadline,
       status = EXCLUDED.status,
       outcome = EXCLUDED.outcome,
       raised = EXCLUDED.raised,
       backer_count = EXCLUDED.backer_count,
       metadata_fetched_at = EXCLUDED.metadata_fetched_at,
       updated_at = now()`,
    [
      row.appId,
      row.creator,
      row.title,
      row.metadataUri,
      row.description,
      row.category,
      row.image,
      row.goal.toString(),
      row.hardCap === null ? null : row.hardCap.toString(),
      row.startsAt === null ? null : row.startsAt.toString(),
      row.deadline.toString(),
      row.status,
      row.outcome,
      row.raised.toString(),
      row.backerCount,
      row.metadataFetchedAt,
    ],
  )
}

/**
 * Replace the IPFS CID references for one campaign.
 *
 * @param client Transaction client.
 * @param appId Decimal campaign app ID.
 * @param cids Current metadata and cover CIDs.
 */
async function replaceCampaignCids(client: PoolClient, appId: string, cids: readonly CampaignCid[]): Promise<void> {
  await client.query('DELETE FROM catalog_campaign_cids WHERE app_id = $1', [appId])
  for (const { cid, kind } of cids) {
    await client.query('INSERT INTO catalog_campaign_cids (app_id, cid, kind) VALUES ($1, $2, $3)', [appId, cid, kind])
  }
}

/**
 * Insert a structured catalog event unless its dedupe key already exists.
 *
 * @param client Transaction client.
 * @param event Event to insert.
 */
async function insertCatalogEvent(client: PoolClient, event: CatalogEventInput): Promise<void> {
  await client.query(
    `INSERT INTO catalog_events (event_key, app_id, event_type, payload)
     VALUES ($1, $2, $3, $4::jsonb)
     ON CONFLICT (event_key) DO UPDATE SET payload = EXCLUDED.payload
     WHERE catalog_events.event_type = 'aborted' AND catalog_events.payload IS DISTINCT FROM EXCLUDED.payload`,
    [event.key, event.appId, event.type, JSON.stringify(event.payload)],
  )
}

/**
 * Remove one structured catalog event by dedupe key.
 *
 * @param client Transaction client.
 * @param eventKey Event dedupe key.
 */
async function deleteCatalogEvent(client: PoolClient, eventKey: string): Promise<void> {
  await client.query('DELETE FROM catalog_events WHERE event_key = $1', [eventKey])
}

/**
 * Persist the watcher checkpoint round without ever moving it backwards.
 *
 * @param client Transaction client.
 * @param lastRound Last processed round.
 */
async function saveCheckpoint(client: PoolClient, lastRound: bigint): Promise<void> {
  await client.query(
    `INSERT INTO catalog_watcher_checkpoints (name, last_round)
     VALUES ($1, $2::bigint)
     ON CONFLICT (name) DO UPDATE SET
       last_round = GREATEST(catalog_watcher_checkpoints.last_round, EXCLUDED.last_round),
       updated_at = now()`,
    [CATALOG_CHECKPOINT, lastRound.toString()],
  )
}

export {
  deleteCatalogEvent,
  getCheckpoint,
  insertCatalogEvent,
  loadCampaignsNeedingRefresh,
  loadCatalogRows,
  replaceCampaignCids,
  saveCheckpoint,
  upsertCatalogRow,
  withWatcherLock,
}
export type { CatalogEventInput, CatalogEventType, CatalogOutcome, CatalogStatus, CatalogSyncRow, ExistingCatalogRow }

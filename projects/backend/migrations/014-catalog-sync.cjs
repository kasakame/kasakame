/** Catalog watcher checkpoints, structured events, referenced CIDs, and metadata fetch state. */

/**
 * Create watcher sync tables and internal catalog tracking columns.
 *
 * @param pgm Migration builder.
 */
exports.up = (/** @type {import('node-pg-migrate').MigrationBuilder} */ pgm) => {
  pgm.createTable('catalog_watcher_checkpoints', {
    name: { type: 'text', primaryKey: true },
    last_round: { type: 'bigint', notNull: true, default: 0 },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  })
  pgm.addConstraint('catalog_watcher_checkpoints', 'catalog_watcher_checkpoints_round_check', {
    check: 'last_round >= 0',
  })
  pgm.createTable('catalog_events', {
    id: { type: 'bigserial', primaryKey: true },
    event_key: { type: 'text', notNull: true, unique: true },
    app_id: { type: 'text', notNull: true },
    event_type: { type: 'text', notNull: true },
    payload: { type: 'jsonb', notNull: true, default: pgm.func("'{}'::jsonb") },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  })
  pgm.addConstraint('catalog_events', 'catalog_events_type_check', {
    check:
      "event_type IN ('created', 'pledged', 'cancelled', 'aborted', 'claimed', 'refunded', 'deleted', 'funded', 'failed', 'claimable')",
  })
  pgm.createIndex('catalog_events', ['app_id'])
  pgm.createIndex('catalog_events', ['created_at'])
  pgm.createTable(
    'catalog_campaign_cids',
    {
      app_id: { type: 'text', notNull: true },
      cid: { type: 'text', notNull: true },
      kind: { type: 'text', notNull: true },
      created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    },
    { constraints: { primaryKey: ['app_id', 'kind'] } },
  )
  pgm.addConstraint('catalog_campaign_cids', 'catalog_campaign_cids_kind_check', {
    check: "kind IN ('metadata', 'image')",
  })
  pgm.createIndex('catalog_campaign_cids', ['cid'])
  pgm.addColumn('campaign_catalog', {
    metadata_fetched_at: { type: 'timestamptz' },
  })
}

/**
 * Drop watcher sync tables and internal catalog tracking columns.
 *
 * @param pgm Migration builder.
 */
exports.down = (/** @type {import('node-pg-migrate').MigrationBuilder} */ pgm) => {
  pgm.dropColumn('campaign_catalog', 'metadata_fetched_at')
  pgm.dropTable('catalog_campaign_cids')
  pgm.dropTable('catalog_events')
  pgm.dropTable('catalog_watcher_checkpoints')
}

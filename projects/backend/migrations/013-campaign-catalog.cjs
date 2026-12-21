/** Campaign catalog read model synchronized from on-chain state. */

/**
 * Create the campaign catalog table and its lookup indexes.
 *
 * @param pgm Migration builder.
 */
exports.up = (/** @type {import('node-pg-migrate').MigrationBuilder} */ pgm) => {
  pgm.createTable('campaign_catalog', {
    app_id: { type: 'text', primaryKey: true },
    creator: { type: 'text', notNull: true },
    title: { type: 'text', notNull: true },
    metadata_uri: { type: 'text', notNull: true },
    description: { type: 'text' },
    category: { type: 'text' },
    image: { type: 'text' },
    goal: { type: 'bigint', notNull: true },
    hard_cap: { type: 'bigint' },
    starts_at: { type: 'bigint' },
    deadline: { type: 'bigint', notNull: true },
    status: { type: 'text', notNull: true },
    outcome: { type: 'text' },
    raised: { type: 'bigint', notNull: true, default: 0 },
    backer_count: { type: 'integer', notNull: true, default: 0 },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  })
  pgm.addConstraint('campaign_catalog', 'campaign_catalog_status_check', {
    check: "status IN ('live', 'ended', 'deleted')",
  })
  pgm.addConstraint('campaign_catalog', 'campaign_catalog_outcome_check', {
    check: "outcome IS NULL OR outcome IN ('funded', 'failed', 'aborted', 'claimed')",
  })
  pgm.addConstraint('campaign_catalog', 'campaign_catalog_status_outcome_check', {
    check: "(status = 'live' AND outcome IS NULL) OR (status = 'ended' AND outcome IS NOT NULL) OR status = 'deleted'",
  })
  pgm.addConstraint('campaign_catalog', 'campaign_catalog_values_check', {
    check:
      'goal >= 0 AND raised >= 0 AND backer_count >= 0 AND deadline >= 0 AND (hard_cap IS NULL OR hard_cap >= 0) AND (starts_at IS NULL OR starts_at >= 0)',
  })
  pgm.createIndex('campaign_catalog', ['status', 'deadline'])
  pgm.createIndex('campaign_catalog', ['creator'])
  pgm.sql('CREATE INDEX "campaign_catalog_category_lower_index" ON "campaign_catalog" (lower(category))')
  pgm.sql('CREATE INDEX "campaign_catalog_created_at_index" ON "campaign_catalog" ("created_at" DESC)')
  pgm.sql('CREATE INDEX "campaign_catalog_raised_index" ON "campaign_catalog" ("raised" DESC)')
}

/**
 * Drop the campaign catalog table.
 *
 * @param pgm Migration builder.
 */
exports.down = (/** @type {import('node-pg-migrate').MigrationBuilder} */ pgm) => {
  pgm.dropTable('campaign_catalog')
}

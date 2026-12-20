/** User-submitted campaign abuse reports for operator review. */

/**
 * Create the campaign reports table keyed by campaign and reporter.
 *
 * @param pgm Migration builder.
 */
exports.up = (/** @type {import('node-pg-migrate').MigrationBuilder} */ pgm) => {
  pgm.createTable(
    'campaign_reports',
    {
      app_id: { type: 'text', notNull: true },
      reporter: { type: 'text', notNull: true },
      reason: { type: 'text', notNull: true },
      note: { type: 'text' },
      created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
      updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    },
    { constraints: { primaryKey: ['app_id', 'reporter'] } },
  )
}

/**
 * Drop the campaign reports table.
 *
 * @param pgm Migration builder.
 */
exports.down = (/** @type {import('node-pg-migrate').MigrationBuilder} */ pgm) => {
  pgm.dropTable('campaign_reports')
}

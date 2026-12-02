/** Per-address daily upload budget for the shared Pinata account. */

/**
 * Create the upload quota table.
 *
 * @param pgm Migration builder.
 */
exports.up = (/** @type {import('node-pg-migrate').MigrationBuilder} */ pgm) => {
  pgm.createTable(
    'upload_quotas',
    {
      address: { type: 'text', notNull: true },
      day: { type: 'date', notNull: true },
      bytes: { type: 'bigint', notNull: true, default: 0 },
      alerted: { type: 'boolean', notNull: true, default: false },
    },
    { constraints: { primaryKey: ['address', 'day'] } },
  )
}

/**
 * Drop the upload quota table.
 *
 * @param pgm Migration builder.
 */
exports.down = (/** @type {import('node-pg-migrate').MigrationBuilder} */ pgm) => {
  pgm.dropTable('upload_quotas')
}

/** Global daily upload budget for the shared Pinata account. */

/**
 * Create the global upload quota table.
 *
 * @param pgm Migration builder.
 */
exports.up = (/** @type {import('node-pg-migrate').MigrationBuilder} */ pgm) => {
  pgm.createTable('upload_global_quotas', {
    day: { type: 'date', primaryKey: true },
    bytes: { type: 'bigint', notNull: true, default: 0 },
  })
}

/**
 * Drop the global upload quota table.
 *
 * @param pgm Migration builder.
 */
exports.down = (/** @type {import('node-pg-migrate').MigrationBuilder} */ pgm) => {
  pgm.dropTable('upload_global_quotas')
}

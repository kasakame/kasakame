/** Bootstrap snapshot timestamp retained with the watcher checkpoint for replay classification. */

/**
 * Add the bootstrap snapshot timestamp to the watcher checkpoint.
 *
 * @param pgm Migration builder.
 */
exports.up = (/** @type {import('node-pg-migrate').MigrationBuilder} */ pgm) => {
  pgm.addColumn('catalog_watcher_checkpoints', {
    snapshot_timestamp: { type: 'bigint', notNull: true, default: 0 },
  })
}

/**
 * Drop the bootstrap snapshot timestamp from the watcher checkpoint.
 *
 * @param pgm Migration builder.
 */
exports.down = (/** @type {import('node-pg-migrate').MigrationBuilder} */ pgm) => {
  pgm.dropColumn('catalog_watcher_checkpoints', 'snapshot_timestamp')
}

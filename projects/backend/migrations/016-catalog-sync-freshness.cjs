/** Timestamp of the last successful catalog watcher step. */

/**
 * Add the last successful watcher sync timestamp to the catalog checkpoint.
 *
 * @param pgm Migration builder.
 */
exports.up = (/** @type {import('node-pg-migrate').MigrationBuilder} */ pgm) => {
  pgm.addColumn('catalog_watcher_checkpoints', {
    last_synced_at: { type: 'timestamptz' },
  })
  // Existing rows last changed at their final checkpoint write, the closest recorded sync time.
  pgm.sql('UPDATE catalog_watcher_checkpoints SET last_synced_at = updated_at')
}

/**
 * Drop the last successful watcher sync timestamp from the catalog checkpoint.
 *
 * @param pgm Migration builder.
 */
exports.down = (/** @type {import('node-pg-migrate').MigrationBuilder} */ pgm) => {
  pgm.dropColumn('catalog_watcher_checkpoints', 'last_synced_at')
}

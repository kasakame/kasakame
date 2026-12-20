/** Campaigns hidden from the public browse catalog by moderation. */

/**
 * Create the hidden campaign table.
 *
 * @param pgm Migration builder.
 */
exports.up = (/** @type {import('node-pg-migrate').MigrationBuilder} */ pgm) => {
  pgm.createTable('hidden_campaigns', {
    app_id: { type: 'text', primaryKey: true },
    hidden_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  })
}

/**
 * Drop the hidden campaign table.
 *
 * @param pgm Migration builder.
 */
exports.down = (/** @type {import('node-pg-migrate').MigrationBuilder} */ pgm) => {
  pgm.dropTable('hidden_campaigns')
}

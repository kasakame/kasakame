/** Opaque server-side session tokens stored by SHA-256 hash for revocable cookie auth. */

/**
 * Create the sessions table and indexes.
 *
 * @param pgm Migration builder.
 */
exports.up = (/** @type {import('node-pg-migrate').MigrationBuilder} */ pgm) => {
  pgm.createTable('sessions', {
    token_hash: { type: 'text', primaryKey: true },
    address: { type: 'text', notNull: true },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    expires_at: { type: 'timestamptz', notNull: true },
    last_seen_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  })
  pgm.createIndex('sessions', 'address')
  pgm.createIndex('sessions', 'expires_at')
}

/**
 * Drop the sessions table.
 *
 * @param pgm Migration builder.
 */
exports.down = (/** @type {import('node-pg-migrate').MigrationBuilder} */ pgm) => {
  pgm.dropTable('sessions')
}

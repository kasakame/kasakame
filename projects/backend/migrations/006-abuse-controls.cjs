/** Blocked uploaders and the CID takedown audit trail. */

/**
 * Create the blocked-address and takedown audit tables.
 *
 * @param pgm Migration builder.
 */
exports.up = (/** @type {import('node-pg-migrate').MigrationBuilder} */ pgm) => {
  pgm.createTable('blocked_addresses', {
    address: { type: 'text', primaryKey: true },
    reason: { type: 'text', notNull: true },
    blocked_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  })
  pgm.createTable(
    'takedown_cids',
    {
      address: { type: 'text', notNull: true },
      cid: { type: 'text', notNull: true },
      reason: { type: 'text', notNull: true },
      status: { type: 'text', notNull: true },
      attempted_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    },
    { constraints: { primaryKey: ['address', 'cid'] } },
  )
}

/**
 * Drop the takedown audit and blocked-address tables.
 *
 * @param pgm Migration builder.
 */
exports.down = (/** @type {import('node-pg-migrate').MigrationBuilder} */ pgm) => {
  pgm.dropTable('takedown_cids')
  pgm.dropTable('blocked_addresses')
}

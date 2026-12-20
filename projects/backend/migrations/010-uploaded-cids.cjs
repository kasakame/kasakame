/** Successful uploads per wallet for abuse takedown and Pinata attribution. */

/**
 * Create the uploaded CIDs table.
 *
 * @param pgm Migration builder.
 */
exports.up = (/** @type {import('node-pg-migrate').MigrationBuilder} */ pgm) => {
  pgm.createTable(
    'uploaded_cids',
    {
      address: { type: 'text', notNull: true },
      cid: { type: 'text', notNull: true },
      kind: { type: 'text', notNull: true },
      bytes: { type: 'bigint', notNull: true },
      created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    },
    { constraints: { primaryKey: ['address', 'cid'] } },
  )
}

/**
 * Drop the uploaded CIDs table.
 *
 * @param pgm Migration builder.
 */
exports.down = (/** @type {import('node-pg-migrate').MigrationBuilder} */ pgm) => {
  pgm.dropTable('uploaded_cids')
}

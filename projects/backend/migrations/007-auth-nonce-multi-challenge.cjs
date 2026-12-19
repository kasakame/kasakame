/** Allow multiple concurrent sign-in nonces per address. */

/**
 * Drop the single-live-nonce index so capped concurrent challenges can coexist.
 *
 * @param pgm Migration builder.
 */
exports.up = (/** @type {import('node-pg-migrate').MigrationBuilder} */ pgm) => {
  pgm.sql('DROP INDEX auth_nonces_live_address_idx')
}

/**
 * Reconcile duplicate live nonces and restore the single-live-nonce index.
 *
 * @param pgm Migration builder.
 */
exports.down = (/** @type {import('node-pg-migrate').MigrationBuilder} */ pgm) => {
  pgm.sql(`
    UPDATE auth_nonces SET used_at = now()
    WHERE nonce IN (
      SELECT nonce FROM (
        SELECT nonce, row_number() OVER (PARTITION BY address ORDER BY created_at DESC, nonce) AS rn
        FROM auth_nonces WHERE used_at IS NULL
      ) ranked WHERE rn > 1
    )
  `)
  pgm.sql('CREATE UNIQUE INDEX auth_nonces_live_address_idx ON auth_nonces (address) WHERE used_at IS NULL')
}

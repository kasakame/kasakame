# Backend

Optional Fastify + Postgres service (`projects/backend/`) for wallet-signature authentication, user profiles and settings, IPFS image/metadata pinning, and the campaign catalog read model with its chain watcher. Browsing, pledging, claiming, refunding, and deletion work without it; creating a campaign through the frontend UI uses it to pin cover images and metadata.

## Setup

1. Copy `.env.template` to `projects/backend/.env` and configure:
   - `HOST` and `PORT`: listen interface (default `127.0.0.1:3001`); set `HOST=0.0.0.0` in containers. `PORT` must be an integer `1..65535`.
   - `DB_POOL_MAX`: optional Postgres pool size cap (`1..100`, default `10`).
   - `LOG_LEVEL`: Pino log level (`fatal`, `error`, `warn`, `info`, `debug`, `trace`, or `silent`; default `info`).
   - `APP_DOMAIN` and `APP_URI`: must match the frontend origin exactly (wallets hash the domain into the ARC-60 signing payload); `APP_URI` must be a valid http(s) URL without query or fragment, and is also the only CORS-allowed origin and the required `Origin` on non-safe requests.
   - `EMAIL_ENCRYPTION_KEY`: base64-encoded 32-byte key for encrypting notification email at rest (`openssl rand -base64 32`); startup rejects missing, malformed, or placeholder values.
   - `GENESIS_HASH`: optional base64 32-byte hash that pins the transaction-signature fallback to one network.
   - `TRUST_PROXY`: comma-separated trusted proxy addresses/CIDRs (hop counts are rejected because they cannot validate the proxy). Required behind a reverse proxy; leave unset only for direct local access. List every proxy hop: `@fastify/proxy-addr` resolves the client from the socket inward and ignores entries beyond the first untrusted hop, so a proxy that overwrites or appends `X-Forwarded-For` is safe.
   - `IPFS_GATEWAY`: optional IPFS gateway root used by the catalog watcher for metadata fetches and printed in the `GATEWAY=` line by `npm run upload-image` (default `https://green-cooperative-koi-991.mypinata.cloud/ipfs/`); blank values fall back to the default and trailing slashes are normalized. Server startup validates it when `WATCHER_ENABLED=true`; `upload-image` validates it directly.
   - `PINATA_API_URL`: optional Pinata API base URL (default `https://api.pinata.cloud`); startup accepts http(s) URLs without query or fragment, strips trailing slashes, and `abuse:takedown` uses it for unpinning so integration tests can target a local fake server.
   - **Catalog watcher:** disabled unless `WATCHER_ENABLED=true`. When enabled, `ALGOD_SERVER` and `INDEXER_SERVER` (validated http(s) URLs without query or fragment), `REGISTRY_APP_ID` and `VAULT_APP_ID` (positive uint64 decimal app IDs), and `DB_POOL_MAX` of at least `2` (so the advisory-lock connection leaves a connection for step queries) are required; optional `ALGOD_PORT`/`INDEXER_PORT` (`1..65535`, defaulting to the server URL's port or the protocol default), `ALGOD_TOKEN`/`INDEXER_TOKEN`, and `WATCHER_POLL_INTERVAL_MS` (`100..300000`, default `5000`) tune the watcher. Startup configures `@kasakame/sdk` with those endpoints and app IDs, starts the watcher loop in-process, and stops it before draining Fastify and Postgres on `SIGTERM`/`SIGINT`.
   - Server startup parses and validates every server setting once into a typed config object injected into Fastify alongside the Postgres pool; blank required values, template placeholders such as `change-me`, malformed `APP_URI`, database URLs, hashes, encryption keys, proxy lists, log levels, ports, pool caps, Pinata API URLs, or watcher settings (including `IPFS_GATEWAY` when enabled) stop the process before it listens.
2. Start Postgres and run migrations:

   ```bash
   cd projects/backend
   docker compose up -d
   npm run db:migrate
   npm run dev          # listens on http://127.0.0.1:3001 (override with HOST and PORT)
   ```

   Run `npm run db:rollback` to revert the latest migration. Migration commands run in single-transaction mode so migration `009`'s table lock, backfill, and rollback restore execute atomically. `npm run db:check` verifies the full migration round-trip against a throwaway `kasakame_migration_check_<suffix>` database: every migration runs up from an empty database, rolls all the way down to no application schema objects, runs up again, and a repeated up is a no-op before the database is dropped.

## HTTP routes and rate limits

Rate limits and keying live in `projects/backend/src/rate-limit.ts`; over-limit requests return `429` with `Retry-After`, `X-RateLimit-*` headers exposed through CORS, and an `{ "error": "..." }` body. All per-IP limits group IPv6 clients by `/64`; `ipaddr.js` normalizes addresses, including IPv4-mapped IPv6, zone IDs, and bracketed or port-suffixed inputs. Counters are in-memory per process, so they reset on restart and are not shared across instances. `SIGTERM` and `SIGINT` drain in-flight requests, reap idle keep-alive sockets every 50 ms while Fastify closes, and drain the Postgres pool through its `onClose` hook, force-exiting if Fastify drain exceeds 5 s or total shutdown exceeds 10 s. `@fastify/cors` allows only `APP_URI` as the origin with `credentials: true`, adds `Vary: Origin`, allows `content-type` and `x-request-id` headers, exposes rate-limit and `x-request-id` headers, and caches preflight responses for 600 s with `Access-Control-Max-Age`. Every non-safe request (any method other than `GET`, `HEAD`, and `OPTIONS`) must send `Origin` exactly equal to `APP_URI`; missing or mismatched origins return `403 { "error": "origin not allowed" }` before authentication or body parsing.

Request bodies and query strings are validated by Fastify JSON Schemas built with TypeBox (`projects/backend/src/schemas.ts` for shared routes and Ajv formats, `projects/backend/src/catalog/schemas.ts` for the catalog), and response schemas serialize only declared fields with `fast-json-stringify`, stripping unmodeled fields from public profiles. The same route schemas generate the committed [`openapi.yaml`](../projects/backend/openapi.yaml) document through `@fastify/swagger`; run `npm run spec:report` in `projects/backend` to regenerate it, and `npm run spec:check` fails when the committed spec drifts. The offline contract spec (`src/frontend-contract.spec.ts`) checks the routes, methods, query and body fields, and response fields consumed by `projects/frontend/src/lib/backend/*` against the pinned spec. JSON request bodies are capped per route: auth challenge `1 KiB`, auth verify routes `8 KiB`, profile writes `8 KiB`, settings writes `1 KiB`, report writes `4 KiB`, and metadata uploads `16 KiB`; image uploads keep the 5 MiB cap.

| Route | Auth | Limit | Purpose |
| --- | --- | --- | --- |
| `GET /health/live` | Public | — | Liveness probe: DB-free `{ "status": "ok" }` |
| `GET /health/ready`, `GET /health` | Public | 30 req/min, shared | Readiness probe: runs `SELECT 1`, returns `503` when Postgres is unavailable (`GET /health` is an alias) |
| `POST /auth/challenge` | Public | 30 req/min | Issue single-use sign-in nonce |
| `POST /auth/verify` | Public | 30 req/min | Verify ARC-60 `signData` proof; create session cookie |
| `POST /auth/verify-txn` | Public | 30 req/min | Verify an unbroadcastable zero self-payment fallback; create session cookie |
| `POST /auth/logout` | Public | 30 req/min | Revoke the current session, if any, and clear the cookie |
| `POST /auth/logout-all` | Session | 30/min per wallet + 60/min per IP | Revoke every session for the authenticated wallet and clear the cookie |
| `GET /me` | Session | 30/min per wallet + 60/min per IP | Return authenticated address |
| `GET /profiles?address=` | Public | 30 req/min | Public profile only (email excluded) |
| `GET /profiles/batch?addresses=` | Public | 30 req/min | Batch public profiles for up to 50 addresses (email excluded; duplicates deduplicated) |
| `GET /moderation/blocked-addresses` | Public | 30 req/min | Blocked creator `addresses` and hidden campaign `campaign_ids` the frontend browse cache reads to hide non-deleted spam campaigns (`Cache-Control: public, max-age=30`) |
| `GET /campaigns` | Public | 30 req/min | Paginated public catalog browse with status, category, search, and sort controls |
| `GET /campaigns/:appId` | Public | 30 req/min | Public catalog detail for live, ended, and deleted campaigns (`404` when unknown or moderation-hidden) |
| `POST /moderation/reports` | Session | 5/min per wallet + 60/min per IP; 20 new reports/UTC day per wallet | Record or update a campaign abuse report for operator review (no automatic blocking or hiding) |
| `GET /profiles/me`, `PUT /profiles`, `DELETE /profiles/me` | Session | 30/min per wallet + 60/min per IP, per route | Owner profile read/write/delete (`GET` includes decrypted private email; `DELETE` removes profile, contact, and settings) |
| `GET /settings`, `PUT /settings` | Session | 30/min per wallet + 60/min per IP, per route | Owner notification settings read/write |
| `POST /uploads` | Session | 10/min per wallet + 30/min per IP; 50 MiB/day per wallet + 1 GiB/day global | Validate, re-encode, and pin cover (`kind=cover`, default) or avatar (`kind=avatar`) image to IPFS |
| `POST /uploads/metadata` | Session | 10/min per wallet + 30/min per IP; 50 MiB/day per wallet + 1 GiB/day global | Validate and pin ARC-3-style metadata JSON to IPFS |

- **Sign-in challenges:** up to five live nonces per address stay valid so concurrent wallet prompts cannot invalidate each other; issuing a challenge serializes per address with a transaction-scoped advisory lock, atomically inserts the new nonce while pruning expired and overflow rows for that address in one CTE, and runs a table-wide expired sweep at most once per minute per process.
- **Verification order and logging:** request schema validation rejects malformed addresses with `400` before decoding, non-canonical or malformed base64 fields and non-hex or control-character nonces return `400` before Postgres; both verify routes check the request and Ed25519 signature before querying Postgres, log the `ValidationError` reason at `info`, and return a generic `400` body.
- **Sessions:** successful verification creates a seven-day opaque session in `sessions` and sets it as a host-only cookie. A random 32-byte token is returned only in the cookie; the table stores its SHA-256 hex hash with the wallet address, `created_at`, `expires_at`, and `last_seen_at`. Cookies are `HttpOnly`, `SameSite=Lax`, `Path=/`, and host-only (no `Domain` attribute); HTTPS uses `__Host-session` with `Secure`, while local HTTP uses `session`. Authentication reads the session with `SELECT` and refreshes `last_seen_at` only when older than five minutes; expired sessions are deleted and return `401` while clearing the cookie, unknown cookies return `401` and clear the cookie without writing to Postgres, and a table-wide expired sweep runs at most once per minute per process on sign-in.
- **Logout and revocation:** `POST /auth/logout` deletes the current session row when a cookie is present and clears the cookie; `POST /auth/logout-all` deletes every session row for the authenticated wallet. Blocking an address also deletes all of its sessions, so existing cookies stop working immediately.
- **Login fallback:** the signed payment is a zero self-payment with no group or lease; the fee is `0` or at most `2,000 µA` with rounds `1..2`; `GENESIS_HASH` pins the network when set. Accepted proofs are never broadcast.
- **Profiles:** `GET /profiles` validates the address and is rate-limited per IP. `GET /profiles/batch` accepts one or repeated `addresses` query parameters for up to 50 valid Algorand addresses, returns matching public profiles without `email`, omits blocked profiles and missing addresses, deduplicates addresses before one Postgres query, rejects missing, empty, invalid, or over-cap lists with `400`, and uses the same 30 req/min per-IP limit as single-address lookups. Owner profile/settings routes are rate-limited per wallet. Profile writes are schema-validated: `avatar_cid` is a CID, `email` is an address, fields reject NUL and control characters (bio allows LF/CR newlines), empty strings normalize to `NULL`, and invalid writes return client-safe validation detail. Blocked addresses cannot update profiles (`403` before body parsing), and `GET /profiles` returns `404` for their public profile while leaving stored rows intact until unblocked. Notification email is stored only in `notification_contacts`, encrypted with AES-256-GCM using `EMAIL_ENCRYPTION_KEY`, a fresh 12-byte IV per write, the wallet address as AAD, and a stored `key_version` (currently `1`). Owner reads decrypt it, empty or null email deletes the contact row, and `profiles` stays public and email-free. `DELETE /profiles/me` removes the caller's profile, encrypted notification contact via cascade, and settings in one statement, returns `204 No Content` idempotently when no rows exist, and leaves `GET /profiles` and `GET /profiles/me` returning `404` while `GET /settings` returns defaults. Migration `009` requires a valid `EMAIL_ENCRYPTION_KEY` when it must backfill existing emails or restore stored contacts during rollback, and fails without changing data; rollback restores stored emails to `profiles.email` before dropping `notification_contacts`.

## Campaign catalog

`campaign_catalog` is the backend's read-only campaign catalog, one row per indexed campaign (`app_id`, `creator`, `title`, `metadata_uri`, cached IPFS `description`/`category`/`image`, `goal`, `hard_cap`, `starts_at`, `deadline`, `status`, `outcome`, `raised`, `backer_count`, `metadata_fetched_at`, `created_at`, `updated_at`). Amounts are stored as microAlgo `bigint` values and serialized as decimal strings; `hard_cap` and `starts_at` are `NULL` when uncapped or immediately open. `status` is `live`, `ended`, or `deleted`; `outcome` is `NULL` while live, `funded`/`failed`/`aborted`/`claimed` on ended campaigns, and may stay `NULL` for a deleted campaign without a settled result (`funded`/`claimed` outcomes on ended campaigns satisfy the funded filter, and `failed`/`aborted` outcomes on ended campaigns satisfy the failed filter). The table constrains normalized cached metadata (`description` ≤ 2,000 chars, `category` ≤ 64 chars, `image` an `ipfs://` CID) and the chain watcher validates metadata before upserting rows from Registry, Campaign, and ClaimsVault state; the catalog is derived data, and the on-chain contract and indexer remain the source of truth and fallback.

- **Browse (`GET /campaigns`):** query parameters are `limit` (`1..50`, default `24`), `offset` (default `0`), `status` (`live`, `ended`, `deleted`, `funded`, or `failed`), `category` (case-insensitive exact match, ≤ 64 chars), `search` (case-insensitive substring in title, description, or category backed by a trigram GIN index, ≤ 100 chars), and `sort` (`newest` by `created_at`, `ending-soon` with live campaigns first by `deadline`, or `most-funded` by `raised`). Responses return `{ campaigns, next_offset }` where `next_offset` is `null` on the last page.
- **Detail (`GET /campaigns/:appId`):** returns one live, ended, or deleted catalog campaign; malformed or overflowing app IDs return `400` and unknown campaigns return `404`.
- **Moderation:** non-deleted campaigns (live and ended) from blocked creators or in `hidden_campaigns` are omitted from browse and return `404` on detail, matching the chain-only browse behavior. Deleted campaigns with a refundable balance (`raised > 0` and outcome `failed` or `aborted`) stay visible regardless of moderation; other deleted campaigns follow the same moderation rules as non-deleted rows.

### Catalog chain watcher

When `WATCHER_ENABLED=true`, the backend runs a background watcher built on published `@kasakame/sdk` reads (`fetchCampaignIds`, `fetchCampaignHeader`, `fetchPledges`, `fetchSpends`, `fetchVaultBoxOrUndefined`, `campaignStatus`) and raw indexer block and history lookups. Migration `014` adds `catalog_watcher_checkpoints`, `catalog_events`, `catalog_campaign_cids`, and `campaign_catalog.metadata_fetched_at`; `015` adds `catalog_watcher_checkpoints.snapshot_timestamp` so replay distinguishes failures folded into the bootstrap snapshot from historical failures.

- **Bootstrap and checkpoints:** each step holds a Postgres session advisory lock so only one watcher process writes at a time. The first step reads the indexer health round, enumerates campaigns from Registry registrations and vault boxes (`fetchCampaignIds`), snapshots each campaign from chain state using that round's block timestamp, upserts catalog rows and referenced CIDs, and stores the checkpoint (`catalog_watcher_checkpoints.last_round`) in the same transaction. Bootstrap discovers campaigns that are currently registered or hold a vault box; campaigns finalized (unregistered and vault box released) before the watcher first runs are not backfilled because they have no on-chain discovery reference. Bootstrap emits no historical events so enabling the watcher never floods notifications for pre-existing campaigns. Later steps read `last_round`, scan confirmed blocks in batches of up to 100 rounds (`WATCHER_POLL_INTERVAL_MS` between polls), refresh affected campaigns plus a rotating batch of live campaigns and rows with pending metadata, and advance the checkpoint atomically with rows, CIDs, and events; checkpoints never move backwards. Deadline checks use the latest processed block timestamp. A step failure leaves the checkpoint unchanged so the next poll retries; replays recompute `raised` from the SDK header and vault-box balance and `backer_count` from SDK pledge/spend reads and dedupe events, so pledges are never double-counted and transitions are never skipped after restart.
- **Lifecycle tracking:** each confirmed block classifies top-level Campaign calls (`create`, `pledge`, `cancelPledge`, `refund`, `claim`, `abort`, `delete`), ClaimsVault refunds declaring a campaign ID, and Registry registrations used to discover campaigns created before the checkpoint. `create` calls must pass this deployment's configured vault app ID, and calls on app IDs outside the catalog's known, newly created, or newly registered campaigns are ignored. Snapshots map `header.status`, `header.deleted`, `campaignStatus`, deadline, cap saturation, observed aborts, and indexed abort history to catalog `status`/`outcome`; deleted zero-pledge campaigns use the delete block timestamp to distinguish an open-unfunded delete (outcome `NULL`) from a failed-in-fact delete; cap-saturated campaigns stay failed and missing delete timestamps stay `NULL`; deleted rows without recovered fields preserve stored identity fields and claimed amounts while refreshing derived `raised` for failed or aborted rows and `backer_count`, and deleted claimed campaigns keep their recorded `raised` when the header falls back to zero. `raised` comes from the SDK header, the vault box balance for settled failed/aborted campaigns (zero once the box is gone), or the recorded total for claimed rows; `backer_count` counts distinct addresses with at least one live leaf from replayed pledges and spends. On-chain `title` and `metadataUri` values replace NUL bytes with U+FFFD and trim the URI before storage so arbitrary contract bytes cannot fail Postgres text writes. Outcome derivation is deterministic from observed blocks, deadline/cap state, and history so head snapshots and replays do not double-emit events; a cap-saturated `failed` outcome later aborted before the deadline flips to `aborted` and replaces the stale `failed` event.
- **Metadata:** the watcher fetches only plain `ipfs://` CID metadata URIs through `IPFS_GATEWAY` (10 s timeout, 256 KiB cap, no user-supplied HTTP URLs). `description`/`category`/`image` are validated against the shared text length limits and control-character rules (blank values become null, stricter than the upload schemas) before caching; malformed, missing, or oversized blobs cache null fields and mark the metadata fetched, while transient failures (network, stream errors, or any non-2xx gateway response) leave `metadata_fetched_at` null to retry on later steps, including for deleted campaigns; rejected and oversized responses are cancelled.
- **Structured events:** `catalog_events` stores `id`, unique `event_key`, `app_id`, `event_type`, JSONB `payload`, and `created_at`. Lifecycle types are `created`, `pledged`, `cancelled`, `claimed`, `refunded`, and `deleted` with `round` and `txId` payloads. State-transition types are `funded`, `failed`, `claimable`, and `aborted` with `creator`, `title`, `goal`, `raised`, `deadline`, `status` (`ended` for terminal outcomes) and `outcome` (`none` when unset) payloads so the notification dispatcher (#1014) can consume them; `aborted` adds `round` and `txId` when the abort block was observed, updating the stored payload if the block is scanned after head reconciliation, and a failed-to-aborted transition removes the stale `failed` event. Terminal lifecycle rows (`claimed`, `refunded`, `deleted`) are written after derived transition events, and replayed blocks after bootstrap refresh derived events folded into the snapshot so dispatchers see causal order; a replayed refund re-emits `failed` when the campaign was not deleted or cap-saturated and its deadline passed after the bootstrap snapshot round, while historical deadline failures stay silent. Unique keys make event emission idempotent.
- **Referenced CIDs:** `catalog_campaign_cids` stores `(app_id, kind, cid)` for the metadata URI CID (`metadata`) and cached cover image CID (`image`). Rows stay in place when a campaign is deleted so orphaned-upload cleanup (#1023) can treat any listed CID as referenced by an active or deleted campaign.

#### Watcher logs

Structured JSON lines pass through the shared Pino redaction. Round fields and `lag` are decimal strings; `lag` is indexer head minus checkpoint clamped at zero:

| Message | Level | Fields |
| --- | --- | --- |
| `catalog watcher bootstrapped` | info | `round`, `campaigns` |
| `catalog campaign refreshed` | debug | `appId`, `status`, `outcome`, `events` (observed lifecycle event types) |
| `catalog watcher step completed` | info | `rounds`, `campaigns`, `checkpointRound`, `indexerRound`, `lag` (after bootstrap, or when rounds were processed or campaigns changed) |
| `catalog watcher step idle` | debug | `checkpointRound`, `indexerRound`, `lag` (unchanged polls) |
| `catalog watcher heartbeat` | info | `checkpointRound`, `indexerRound`, `lag`, `live`, `metadataPending` (when 60 s elapsed since the previous heartbeat, checked after each poll) |
| `catalog watcher heartbeat failed` | warn | `err`, `heartbeatIntervalMs` |
| `catalog watcher step skipped; advisory lock held` | warn | `retryInMs` (first skipped poll) |
| `catalog watcher step skipped; advisory lock still held` | debug | `skippedPolls`, `retryInMs` (repeated skips) |
| `catalog watcher lock acquired` | info | `skippedPolls` |
| `catalog watcher step failed` | error | `err`, `consecutiveFailures`, `retryInMs`, `checkpointRound`, `indexerRound`, `lag` (status-probe values when available, otherwise last known progress) |
| `catalog metadata unavailable; will retry` | warn | `metadataUri` (first failure per URI) |
| `catalog metadata still unavailable` | debug | `metadataUri`, `attempts` (repeated failures) |
| `catalog metadata recovered` | info | `metadataUri`, `attempts` (first successful metadata fetch after a streak) |

## Upload rules and quotas

- **Daily budget:** both upload routes share a per-wallet quota of **50 MiB/day** (`upload_quotas` table), a global **1 GiB/day** Pinata cap (`upload_global_quotas` table), and limits of **10 req/min per wallet + 30 req/min per IP**. Quota days use the UTC calendar day regardless of the database session timezone, daily quota `429` responses include `Retry-After` pointing to the next UTC midnight reset, and reservations accept only non-negative safe integer byte counts. Authentication and rate limits run in `onRequest`, before the body is buffered. Crossing 25 MiB/day emits one structured `upload_quota_alert` warning per wallet per day for host alerting.
- **Quota before decode:** `POST /uploads` checks the remaining wallet/global budget against the incoming body size before Sharp runs; the final reservation uses the encoded size. A wallet close to its budget can therefore get `429` for a source that would have encoded smaller.
- **Cover images (`POST /uploads` or `?kind=cover`):** max 5 MiB request body; PNG, JPEG, WebP, or GIF up to 4096 px per side (SVG rejected). The decoded `width`, `height`, and `format` are checked against the magic-byte detection. Re-encoded to WebP at 2048 px on the long edge with EXIF rotation applied, metadata stripped, and first frame kept for animated images.
- **Avatar images (`POST /uploads?kind=avatar`):** share the same validation, EXIF rotation, metadata stripping, blocked-address check, rate limits, and daily/global quotas as covers, then center-crop and resize to a 256×256 WebP square. Unknown `kind` values return `400` before quota checks or pinning.
- **Metadata (`POST /uploads/metadata`):** schema-validated ARC-3-style JSON (`name` ≤ 123 UTF-8 bytes, `description` ≤ 2,000, `image` ≤ 512 and `ipfs://<cid>` when present, `category` ≤ 64); optional `tiers` (≤ 10 entries with `amount` in ALGO from 0.1 to 10,000,000,000, `label` ≤ 64, optional `description` ≤ 200), `faq` (≤ 10 entries with `question` ≤ 200 and `answer` ≤ 1,000), and `links` (≤ 10 entries with `label` ≤ 64 and `https://` `url` ≤ 512), all within the 16 KiB request-body cap. Single-line text fields reject all control characters, multiline fields allow LF/CR and reject the rest, required text must contain a non-whitespace character, malformed or non-`https://` URLs and invalid tier amounts return `400`, and empty-string optional fields or empty arrays are omitted; accepts blobs without an image when description, category, tiers, FAQ, or links are present.
- **Uploader attribution:** each successful image or metadata pin records `(address, cid, kind, bytes, created_at)` in `uploaded_cids` (`kind` is `image` or `metadata`; `bytes` is the encoded WebP size or serialized pinned metadata JSON size) and sets `pinataMetadata.keyvalues.address` to the uploader address for wallet-level takedown. Failed pins record nothing; if the attribution insert fails after a successful pin, the route best-effort unpins the CID and returns `500` (quota stays reserved), logging cleanup failures.
- **Blocked addresses:** both upload routes reject an address listed in `blocked_addresses` with `403` after authentication, before any quota is spent.

## Abuse takedown

Authenticated wallets submit reports to `POST /moderation/reports` with `{ "appId": "<appId>", "reason": "spam" | "scam" | "abuse" | "other", "note": "..." }`; `note` is optional, up to 500 characters, and empty notes store `null`. Blocked addresses receive `403` after authentication, before per-wallet rate limiting or body parsing. Reports are limited to **5 req/min per wallet** (60 req/min per IP) and **20 distinct new reports per UTC day per wallet** (`429` with `Retry-After` when exceeded). A repeat report from the same wallet for the same campaign updates `reason`, `note`, and `updated_at` instead of adding a row, even when the wallet has reached its daily new-report cap. Reports stay in `campaign_reports` for operator review without blocking creators or hiding campaigns automatically; inspect them with `SELECT app_id, reporter, reason, note, created_at, updated_at FROM campaign_reports ORDER BY updated_at DESC;` and run takedown or campaign moderation after review.

Block an uploader with one operator command; pass `--all` to unpin every recorded upload from that wallet, or repeat `--cid` to unpin specific CIDs (needs `DATABASE_URL`, plus `PINATA_JWT` whenever `--cid` or `--all` is passed; optional `PINATA_API_URL` overrides the Pinata API base URL):

```bash
cd projects/backend
npm run abuse:takedown -- --address <wallet> --reason "spam campaign" [--cid <cid> ... | --all]
```

- The address is inserted into `blocked_addresses` and its `sessions` rows are deleted in one statement before unpinning, so uploads and existing cookies stop working immediately; the first reason is kept if the address is blocked again.
- Blocking also rejects profile edits and campaign reports, hides the creator's public profile until unblocked, and hides the creator's campaigns from browse: the frontend browse cache reads the blocked list on load. Refundable deleted campaigns stay listed so backers keep refund access, and on-chain registration stays permissionless.
- Each targeted CID is deleted from Pinata; a CID Pinata no longer knows about (404) counts as already unpinned. `--all` looks up every CID recorded for the address in `uploaded_cids`; combining `--all` with `--cid` is rejected.
- Every targeted CID gets a `takedown_cids` row with status `unpinned`, `already-unpinned`, or `failed`; re-running updates the latest outcome, so failed rows show which CIDs may still be pinned.
- Unknown flags, positional arguments, missing or blank `--reason` values, missing flag values, and `--all` combined with `--cid` fail with a clear error and usage before any database or Pinata work.
- The script prints `blocked <address>` and the per-CID outcome (or `no recorded uploads for <address>` for `--all` with none), and exits non-zero when any unpin or audit write fails after processing the remaining CIDs.
- Verify the state and audit trail with:

  ```sql
  SELECT * FROM blocked_addresses WHERE address = '<wallet>';
  SELECT cid, kind, bytes, created_at FROM uploaded_cids WHERE address = '<wallet>' ORDER BY created_at DESC;
  SELECT cid, status, attempted_at FROM takedown_cids WHERE address = '<wallet>' ORDER BY attempted_at DESC;
  ```

Unblock an address after a false positive or appeal (needs `DATABASE_URL`):

```bash
cd projects/backend
npm run abuse:unblock -- --address <wallet>
```

The command deletes the `blocked_addresses` row so the address can sign in and upload again; existing sessions stay revoked until the wallet signs in again. It rejects unknown flags, positional arguments, and missing values with usage before touching the database, prints `unblocked <address>`, and exits non-zero on failures.

Hide or restore one campaign app ID in the public browse catalog (needs `DATABASE_URL`):

```bash
cd projects/backend
npm run abuse:campaign -- --app-id <appId> --hide
npm run abuse:campaign -- --app-id <appId> --unhide
```

`GET /moderation/blocked-addresses` returns blocked creator `addresses` and hidden campaign decimal IDs as `campaign_ids`, ordered numerically, so browse can hide non-deleted campaigns from either source. Backend moderation exposes IDs only and leaves chain state, vault boxes, and refund paths untouched; browse consumers must keep deleted campaigns with refundable vault balances reachable for backer refunds regardless of moderation hiding. The command rejects unknown flags, positional arguments, and ambiguous or missing `--hide`/`--unhide` with usage, and rejects malformed or overflowing app IDs with an error, all before touching the database; it prints `hidden <appId>` or `unhidden <appId>`, and exits non-zero on failures. Inspect hidden IDs with `SELECT app_id, hidden_at FROM hidden_campaigns ORDER BY length(app_id), app_id;`.

## Runtime resilience

- **Postgres:** the pool is created from the validated startup config and registered on Fastify so `app.close()` drains it; it defaults to 10 connections (`DB_POOL_MAX`, 1..100), a 5 s connection timeout, a 10 s server-side statement timeout, and a 15 s client-side query timeout. Idle client errors log through Pino as structured `postgres pool error` entries instead of crashing the process. Failed transactions keep the original error when `ROLLBACK` also fails and discard that client from the pool. `compose.yaml` publishes Postgres on `127.0.0.1:5432` only.
- **Errors:** one global error handler returns `{ "error": "..." }` for every failure: Fastify schema and body validation or `ValidationError` maps to `400` with client-safe detail, rate and quota limits map to `429`, `PinningError` maps to generic `502 { "error": "pinning failed" }`, and unexpected errors map to `500 { "error": "internal server error" }` without internal details. Server faults are logged with the request context; profile and settings writes return validation detail without leaking internal errors.
- **Pinata:** requests target `PINATA_API_URL` (default `https://api.pinata.cloud`); every pin and unpin call times out after 30 s; unpin bodies are drained or cancelled, and error responses read only a bounded 4 KiB prefix before cancelling the stream. Pinata failures return `502 { "error": "pinning failed" }`, and server logs include a bounded, single-line upstream error snippet.
- **Watcher:** poll-step failures log as structured `catalog watcher step failed` errors with checkpoint/indexer context, consecutive-failure count, and retry delay, then retry on the next poll without stopping the HTTP server; a session advisory lock skips overlapping watcher processes and logs the skip distinctly. Transient metadata failures warn once per URI, repeat at debug, and log recovery once; invalid metadata is cached as null fields. Active steps log progress summaries, idle polls log at debug, and a 60 s heartbeat reports checkpoint, indexer head, lag, and catalog counts ([watcher log messages](#watcher-logs)). Graceful shutdown stops the watcher before draining Fastify and Postgres; the 10 s hard deadline bounds in-flight SDK/indexer calls that do not accept an abort signal.
- **Logging and headers:** `LOG_LEVEL` configures Pino (default `info`); a safe incoming `x-request-id` is reused and request logs carry the correlation ID, otherwise a UUID is generated, and responses echo the ID in `x-request-id` (exposed via CORS). Pino redacts `req.headers.cookie`, `req.headers.authorization`, and `res.headers["set-cookie"]`, recursively redacts structured fields containing `email`, `token`, `cookie`, `secret`, `password`, `authorization`, or `jwt` (including child-logger bindings), and scrubs email addresses, sensitive key-value assignments, bearer tokens, and session cookies inside log strings without mangling ordinary identifiers or filenames. `@fastify/helmet` supplies `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Content-Security-Policy: default-src 'none';frame-ancestors 'none'`, and `Cross-Origin-Resource-Policy: cross-origin`. Responses default to `Cache-Control: no-store`; `GET /moderation/blocked-addresses` uses `Cache-Control: public, max-age=30`.

## Layout and verification

Folder layout and import boundaries live in [`conventions.md#backend`](conventions.md#backend) (`migrations/` holds `.cjs` files for `node-pg-migrate`).

```bash
cd projects/backend
npm run format && npm run lint && npm run check-types && npm run spec:check && npm run build && npm run test:coverage
npm run spec:report   # regenerate openapi.yaml after route schema changes
npm run db:check
npm run test:integration
npm run test:integration:localnet   # LocalNet catalog-watcher suite (Docker + AlgoKit)
```

Tests create and migrate a throwaway `kasakame_test` database using `DATABASE_URL` against a running Postgres instance (100% coverage; exclusions in [`testing.md#coverage`](testing.md#coverage)). `npm run test:integration` rebuilds `dist/` and runs the black-box HTTP suite against the migrated test database and a local fake Pinata server ([`testing.md#backend-http-integration`](testing.md#backend-http-integration)). `npm run test:integration:localnet` deploys Registry and ClaimsVault on LocalNet, runs real SDK campaign lifecycles, and verifies the catalog watcher against the live indexer and Postgres ([`testing.md#backend-localnet-integration`](testing.md#backend-localnet-integration)).

## Related docs

- [`architecture.md`](architecture.md) — service role and privacy boundary
- [`frontend.md`](frontend.md) — frontend auth, profile, and upload integration

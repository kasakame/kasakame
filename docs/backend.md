# Backend

Optional Fastify + Postgres service (`projects/backend/`) for wallet-signature authentication, user profiles and settings, and IPFS image/metadata pinning. Browsing, pledging, claiming, refunding, and deletion work without it; creating a campaign through the frontend UI uses it to pin cover images and metadata.

## Setup

1. Copy `.env.template` to `projects/backend/.env` and configure:
   - `SESSION_SECRET`: at least 32 bytes (`openssl rand -hex 32`); startup rejects missing, short, or placeholder values.
   - `APP_DOMAIN` and `APP_URI`: must match the frontend origin exactly (wallets hash the domain into the ARC-60 signing payload).
   - `GENESIS_HASH`: optional base64 32-byte hash that pins the transaction-signature fallback to one network.
2. Start Postgres and run migrations:

   ```bash
   cd projects/backend
   docker compose up -d
   npm run db:migrate
   npm run dev          # listens on http://127.0.0.1:3001 (override with PORT)
   ```

## HTTP routes and rate limits

Per-address limits live in `projects/backend/src/rate-limit.ts`; over-limit requests return `429`.

| Route | Auth | Limit | Purpose |
| --- | --- | --- | --- |
| `GET /health` | Public | — | Health check |
| `POST /auth/challenge` | Public | 30 req/min | Issue single-use sign-in nonce |
| `POST /auth/verify` | Public | 30 req/min | Verify ARC-60 `signData` proof; issue JWT |
| `POST /auth/verify-txn` | Public | 30 req/min | Verify an unbroadcastable zero self-payment fallback; issue JWT |
| `GET /me` | JWT | — | Return authenticated address |
| `GET /profiles?address=` | Public | — | Public profile only (email excluded) |
| `GET /profiles/me`, `PUT /profiles` | JWT | 30 req/min | Owner profile read/write (includes private email) |
| `GET /settings`, `PUT /settings` | JWT | 30 req/min | Owner notification settings read/write |
| `POST /uploads` | JWT | 10 req/min + 50 MiB/day | Validate, re-encode, and pin cover image to IPFS |
| `POST /uploads/metadata` | JWT | 10 req/min + 50 MiB/day | Validate and pin ARC-3-style metadata JSON to IPFS |

- **Login fallback:** the signed payment is a zero self-payment with no group or lease; the fee is `0` or at most `2,000 µA` with rounds `1..2`; `GENESIS_HASH` pins the network when set. Accepted proofs are never broadcast.

## Upload rules and quotas

- **Daily budget:** both upload routes share a per-wallet quota of **50 MiB/day** (`upload_quotas` table) and **10 req/min**. Crossing 25 MiB/day emits one structured `upload_quota_alert` warning per wallet per day for host alerting.
- **Cover images (`POST /uploads`):** max 5 MiB request body; PNG, JPEG, WebP, or GIF up to 4096 px per side (SVG rejected). Re-encoded to WebP at 2048 px on the long edge with EXIF rotation applied, metadata stripped, and first frame kept for animated images.
- **Metadata (`POST /uploads/metadata`):** ARC-3-style JSON (`name` ≤ 123 chars, `description` ≤ 2,000, `image` ≤ 512 and `ipfs://<cid>` when present, `category` ≤ 64); accepts blobs without an image when description or category is present. Profile writes validate `avatar_cid` as a CID and `email` as a control-character-free address.

## Layout and verification

Folder layout and import boundaries live in [`conventions.md#backend`](conventions.md#backend) (`migrations/` holds `.cjs` files for `node-pg-migrate`).

```bash
cd projects/backend
npm run format && npm run lint && npm run check-types && npm run build && npm run test:coverage
```

Tests create and migrate a throwaway `kasakame_test` database using `DATABASE_URL` against a running Postgres instance (100% coverage; exclusions in [`testing.md#coverage`](testing.md#coverage)).

## Related docs

- [`architecture.md`](architecture.md) — service role and privacy boundary
- [`frontend.md`](frontend.md) — frontend auth, profile, and upload integration

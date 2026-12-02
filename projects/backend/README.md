# Backend

The optional Fastify + Postgres service for wallet-signature auth, profiles and
settings storage, and IPFS image and metadata pinning. Browsing, pledging,
claiming, and refunding work without it; creating a campaign through the UI
needs it to pin the required cover and metadata.

## Setup

1. Copy the environment template and set the required values:

   ```bash
   cp .env.template .env
   ```

   `SESSION_SECRET` must be at least 32 bytes. Generate one with
   `openssl rand -hex 32`. The server rejects a missing value, a known
   placeholder, or a value shorter than 32 bytes at startup.

   `APP_DOMAIN` and `APP_URI` must match the frontend origin exactly. Wallets
   hash the domain into the ARC-60 signing input.

2. Start Postgres and apply the migrations:

   ```bash
   docker compose up -d
   npm run db:migrate
   ```

3. Start the service:

   ```bash
   npm run dev
   ```

   The API listens on `http://127.0.0.1:3001` by default. Set `PORT` to change
   it.

## Layout

`src/app.ts` composes Fastify and registers the concern routes:

```text
src/
├── app.ts              # Fastify composition, CORS, OPTIONS, health
├── index.ts            # listen entry
├── db.ts               # Postgres pool
├── http.ts             # status codes, authenticatedAddress, request typing
├── auth/
│   ├── config.ts       # APP_DOMAIN, APP_URI, session secret
│   ├── challenge.ts    # nonces, login note, login payment decode
│   ├── verify.ts       # ARC-60 and transaction-proof verification
│   ├── token.ts        # JWT issue/verify and authenticate
│   └── routes.ts       # /auth endpoints and /me
├── profiles/
│   ├── routes.ts       # /profiles and /settings
│   └── store.ts        # SQL reads and writes
├── uploads/
│   ├── routes.ts       # /uploads endpoints, image parser, quota gate
│   ├── cover.ts        # magic-byte validation and WebP re-encode
│   ├── quota.ts        # per-address daily upload budget
│   └── pinata.ts       # Pinata pinning
└── test-fixtures.ts    # shared auth test helpers
```

`npm run build` cleans `dist` first and emits only runtime modules. Coverage
gates every source module except the listen entry and the shared test fixtures.

## Upload limits

Both upload routes share a per-wallet budget of 50 MiB per day and a limit of 10
requests per minute; over-limit requests return `429`. The daily counter lives in
`upload_quotas`. When a wallet crosses 25 MiB in a day, the service logs one
structured `upload_quota_alert` warning per wallet per day, so point host
alerting at that event.

Covers must be PNG, JPEG, WebP, or GIF and at most 4096 pixels per side. The
backend re-encodes each cover to WebP at 2048 pixels on the long edge, applies
EXIF rotation, strips metadata, and keeps the first frame of animated images.
SVG is rejected because it can carry scripts.

## Checks

Run the checks from this directory:

```bash
npm run check-types
npm run lint
npm run format
npm run test:coverage
```

The tests create and migrate a throwaway `kasakame_test` database, so
`DATABASE_URL` must point at a running Postgres instance.

## Related docs

- [`../../docs/architecture.md`](../../docs/architecture.md) describes the
  service's role in the protocol.
- [`../../docs/frontend.md`](../../docs/frontend.md) covers the frontend
  integration.

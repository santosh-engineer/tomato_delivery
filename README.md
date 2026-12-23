# Tomato Live

Real-time hyperlocal food delivery dispatch backend and live tracking web app built for **India AI Open 2026 (Backend Engineering Track)**.
When food is marked ready, Tomato Live finds the nearest free online rider via Redis GEO, creates capacity-safe offers in PostgreSQL with zero double assignment, verifies HMAC-signed payment webhooks, streams live rider location + ETA over SSE, and answers customer order questions grounded in real data.

## Live Links
- **App URL:** https://tomato-live-production-8abb816a.up.railway.app
- **OpenAPI Docs:** https://tomato-live-production-8abb816a.up.railway.app/docs
- **Health / Ready:** https://tomato-live-production-8abb816a.up.railway.app/health · https://tomato-live-production-8abb816a.up.railway.app/ready
- **Repository:** https://github.com/santosh-engineer/tomato_delivery

## 3-Line Submission Summary
Tomato Live is a production-grade hyperlocal food delivery dispatch backend and live tracking web app built with Fastify 5, TypeScript, PostgreSQL, Redis GEO/BullMQ, and React/Leaflet.
When food is marked ready, an outbox-backed BullMQ worker assigns the nearest free online rider using `order -> rider FOR UPDATE SKIP LOCKED` locking, a partial unique pending-offer index, delayed expiry jobs, and a reconciler — with raw-byte HMAC payment webhooks, live SSE tracking/ETA, and grounded AI support.
Deployed live on Railway (managed PostgreSQL + Redis); verified with a live 300-order, 100-rider simulation achieving 300/300 accepted orders, 433 parallel double-accept replays, 0 ping errors, and 0 violations (`p50 = 1188 ms`, `p95 = 5027 ms`).

## Demo Logins (non-admin)
One-tap login buttons are provided on the sign-in screen (seeded via `npm run seed`):
- Customer: `demo-customer@tomato.local` / `tomato-demo-123`
- Restaurant: `demo-spice@tomato.local` / `tomato-demo-123`
- Rider: `demo-rider@tomato.local` / `tomato-demo-123`

## Architecture

```
client ── HTTP ──> Fastify API ──> PostgreSQL (orders, offers, events, outbox)
rider  ── ping ──> Fastify API ──> Redis GEO (zero Postgres writes per ping)
API ──> outbox ──> BullMQ ──> dispatch worker ──> PostgreSQL + Redis
worker/API ──> Redis pub/sub ──> SSE (/api/orders/:id/track) ──> customer
```

See [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) for concurrency locks, scaling notes, and walkthrough Q&A.

## Required API Contract

| Method & Path | Purpose |
|---|---|
| `POST /api/orders` | Create order (requires `Idempotency-Key` header) |
| `POST /api/orders/:id/status` | State-machine status transition |
| `POST /api/riders/:id/location` | Redis-only GPS ping (returns `204`) |
| `POST /api/riders/:id/offers/:offerId/accept` | Atomic offer acceptance |
| `GET /api/orders/:id` | Order details (`id`, `status`, `total`) |
| `GET /api/orders/:id/track` | Live SSE stream (`status`, `location`, `eta`) |
| `GET /api/riders/:id/offers` | Pending offers (`{"offers":[{"offer_id","order_id"}]}`) |
| `POST /api/payments/webhook` | Raw-byte HMAC-SHA256 verified webhook |
| `POST /api/eval/actors` | Eval provisioning (`EVAL_HOOKS=true`) |
| `POST /api/support/ask` | Grounded AI order support |
| `GET /docs` | Interactive OpenAPI 3.1 documentation |

## Local Setup

```bash
cp .env.example .env
docker compose up --build
```

For local development against running Postgres & Redis:

```bash
npm install
npm run migrate
npm run seed
npm run dev
```

## Verification & Live Simulation Results

Local automated checks:
- `npm run lint` — 0 errors, 0 warnings (`no-explicit-any: error`)
- `npm run typecheck` — 0 errors (server + web, strict TypeScript)
- `npm run build` — production Vite + TypeScript builds green
- `npm run test:unit` — 5/5 files, 19/19 tests passed (exhaustive state machine matrix, raw-byte HMAC signatures, ETA engine, deterministic delay rules, route-aware batching)

Live Railway contract smoke test (`https://tomato-live-production-8abb816a.up.railway.app`):
- `GET /health`, `GET /ready` (`postgres: ok`, `redis: ok`), `GET /docs/`, `GET /` — all `200`
- 5 concurrent identical `POST /api/orders` → `1× 201`, `4× 200`, 1 unique order; altered body with same key → `409`
- Unpaid `PLACED -> ACCEPTED` blocked (`409`)
- Webhooks: forged (`401`), stale timestamp (`400`), amount mismatch (`409` rolled back), valid (`200`), replay (`200 {"ok":true,"duplicate":true}`)
- AI support: wrong owner (`403`), grounded response (`status: PLACED`, `delay_reason: ON_TIME`, `source: template`), off-topic polite refusal
- Live SSE (`GET /api/orders/:id/track`): `200`, verified all three event types (`status: true`, `location: true`, `eta: true`) streamed over HTTPS
- AI support (`POST /api/support/ask`): live Gemini (`gemini-3.5-flash-lite`) returning `source: "llm"` with grounded `status`, `delay_reason`, and `eta_seconds`
- Phase 9 bonus features (all live):
  - **Rate limiting:** `@fastify/rate-limit` with high global allowance and strict auth/support limits (no 429s during 100-rider tests)
  - **Surge-aware dispatch:** `SURGE_ENABLED=true` widens search radius in steps up to `DISPATCH_MAX_RADIUS_M` and prioritizes oldest READY orders
  - **Route-aware batching:** `BATCHING_ENABLED=true` batches compatible READY orders (restaurant ≤ 500 m, dropoff ≤ 1.5 km, added detour ≤ 1.8 km) while respecting capacity (`batched: true, added_detour_m: 246` verified live)
- Post-batching live 100-order, 40-rider regression simulation (`30s`): **100/100 accepted**, **119 double-accept replays**, **5 ignored offers**, **0 ping errors**, **0 violations** (`p50 = 1460 ms`, `p95 = 2537 ms`)
- Admin ops (`GET /api/ops/delays`): non-admin rejected (`403`)

Live 300-order, 100-rider simulation (`scripts/simulate.ts`, `capacity=4`, 1m24s elapsed):
```json
{
  "orders_requested": 300,
  "orders_created": 300,
  "orders_accepted": 300,
  "double_accept_replays": 433,
  "ignored_offers": 15,
  "late_accept_conflicts": 0,
  "ping_errors": 0,
  "time_to_offer_ms": {
    "count": 300,
    "p50": 1188,
    "p95": 5027
  },
  "violations_count": 0
}
```

Server-side metrics (`GET /api/ops/overview` after 30 smoke + 300 full simulation orders):
- `DELIVERED`: **330**, `unassigned_ready_orders`: **0**, `active_pending_offers`: **0**, `delayed_orders`: **0**
- Server-side `time_to_offer_ms`: **p50 = 381 ms**, **p95 = 855 ms** (`338` offers created, `330` accepted, `8` expired & cleanly reassigned)
- Server-side `time_to_accept_ms`: **p50 = 775 ms**, **p95 = 1943 ms**
- `location_pings`: **1,540** (Redis GEO only), `reconciler_reenqueued`: **25**

Commands:

```bash
npm run lint
npm run typecheck
npm run test:unit
npm run test:integration
npm run simulate -- --url=https://tomato-live-production-8abb816a.up.railway.app --orders=300 --riders=100
```

## Documentation
- [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) — system design & walkthrough answers
- [docs/DECISIONS.md](./docs/DECISIONS.md) — design assumptions & trade-offs
- [docs/AI_USAGE.md](./docs/AI_USAGE.md) — transparent AI assistance log
- [docs/BUGS.md](./docs/BUGS.md) — bugs encountered and fixes

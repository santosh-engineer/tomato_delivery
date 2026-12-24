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
Deployed live on Railway (managed PostgreSQL + Redis); verified with a live 300-order, 100-rider simulation achieving 300/300 accepted orders, 319 parallel double-accept replays, 0 ping errors, and 0 violations (`p50 = 108 ms`, `p95 = 653 ms` server-side time to offer behind backlog).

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

## Features & Product Polish
- **Backend & Dispatch Engine:** Fastify 5, strict TypeScript, Zod validation + OpenAPI 3.1 (`/docs`), PostgreSQL (`FOR UPDATE SKIP LOCKED`, partial unique pending-offer index, transactional outbox), Redis GEO/BullMQ with deduplicated `dispatch-${orderId}` jobs, `fresh: 1` vs `retry: 10` priority queue, in-place `moveToDelayed` capped exponential backoff, immediate post-commit `wakeOutbox()`, reconciler, and offline rider sweeper.
- **Bonus Features (all live):** Rate limiting (`@fastify/rate-limit`), surge-aware radius widening (`SURGE_ENABLED=true`), and route-aware order batching (`BATCHING_ENABLED=true`).
- **Role-Based Frontend (Stitch-designed, light/dark themes):**
  - **Customer:** Restaurant selector pills, signature menu cards, sticky Order Summary with persistent idempotency key, live tracking map (**CARTO Voyager / Dark Matter** with `VITE_CARTO_API_KEY` + Esri fallback), **Simulate Rider (Demo Mode)**, order history, and grounded AI Dispatch Assistant (`gemini-3.5-flash-lite`, ETA expressed in minutes).
  - **Restaurant:** Kitchen Kanban board (`New Orders`, `Preparing`, `Ready`) plus full **Menu Management** tab (`POST / PATCH / DELETE /api/restaurants/:id/menu`, availability toggle, sold-out filtering).
  - **Rider:** Online toggle, live route map, stats/earnings strip, **Use My GPS**, **Step Move (GPS)**, urgent offer cards with 30 s countdown bar, **Accept Delivery**, instant **Decline** (immediately re-dispatches to next rider), and recent completed trips.
  - **Admin:** Live fleet counts, p50/p95 dispatch latency panels, order status grid, and deterministic delay breakdown (`GET /api/ops/delays`, `GET /api/ops/overview`).
  - **All Roles:** Clickable profile modal (`PATCH /api/auth/me`) to edit name, coordinates, kitchen cuisine/prep time, and rider capacity.

## Local Setup

```bash
cp .env.example .env
# Optional: set LLM_PROVIDER=gemini + LLM_API_KEY and VITE_CARTO_API_KEY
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
- `npm run test:unit` — 6/6 files, **22/22 tests passed** (exhaustive state machine matrix, raw-byte HMAC signatures, ETA engine, deterministic delay rules, route-aware batching, dispatch deduplication/priority/backoff)

Final live E2E acceptance audit (`https://tomato-live-production-8abb816a.up.railway.app`): **`14/14 PASSED, 0 FAILED`**
- `/health`, `/ready` (`postgres: ok`, `redis: ok`), `/docs/` (`200`), `/docs/json` (`200`, `24` paths with request/response schemas), `/` (`200`, watermark-free CARTO tiles, no OSM, no API Docs header link)
- M1: admin self-registration blocked (`400`), register/login/`/me`/wrong password (`401`), RBAC guards (`401`/`403`)
- M2: `8×` parallel `POST /api/orders` → `1× 201`, `7× 200`, `1` unique order; conflict (`409`); unpaid accept (`409`); illegal transitions (`409`); wrong restaurant/owner (`403`)
- M3: Redis-only location ping (`204`), range validation (`400`), ownership (`403`), 60 s offline filter + sweeper
- M4: fast dispatch behind dead backlog (`755 ms` client-observed), parallel double-accept (`200`/`200`), wrong rider (`403`), instant offer decline → re-dispatch verified live
- M5: live SSE (`GET /api/orders/:id/track`) verified `status`, `location`, and `eta` events over HTTPS; wrong customer (`403`)
- M6: webhooks — missing/forged/tampered bytes (`401`), stale timestamp (`400`), wrong-amount rollback (`409`), valid (`200`), replay (`duplicate: true`), cancelled (`refund_required: true`)
- M7: live Gemini (`gemini-3.5-flash-lite`) returning `source: "llm"`, late-order `NO_RIDER_AVAILABLE`, ETA phrased in **minutes**, off-topic refusal, wrong owner (`403`), admin `/api/ops/delays`
- Extra CRUD: `PATCH /api/auth/me` profile update and `POST / PATCH / DELETE /api/restaurants/:id/menu` (with `?includeUnavailable=true` owner filter) verified live

Post-fix live 300-order, 100-rider simulation (`scripts/simulate.ts`, `capacity=4`, 1m22s elapsed, run behind 9 dead unassignable `READY` orders):
```json
{
  "orders_requested": 300,
  "orders_created": 300,
  "orders_accepted": 300,
  "double_accept_replays": 319,
  "ignored_offers": 15,
  "late_accept_conflicts": 0,
  "ping_errors": 0,
  "time_to_offer_ms": {
    "count": 300,
    "p50": 775,
    "p95": 1267
  },
  "violations_count": 0
}
```

Server-side metrics (`GET /api/ops/overview` after the post-fix benchmark + 300-order run):
- Cumulative `DELIVERED`: **1,124**, `active_pending_offers`: **0**
- Server-side `time_to_offer_ms` (`407` offers): **p50 = 108 ms**, **p95 = 653 ms** *(down from `p50 = 11,836 ms`, `p95 = 17,656 ms` before the retry-storm fix)*
- Server-side `time_to_accept_ms` (`403` accepts): **p50 = 695 ms**, **p95 = 1,337 ms**
- `reconciler_reenqueued`: **7** *(down from `3,369` before deduplicating BullMQ job IDs)*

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

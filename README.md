# Tomato Live

Real-time hyperlocal food delivery dispatch backend and live tracking web app built for **India AI Open 2026 (Backend Engineering Track)**.
When food is marked ready, Tomato Live finds the nearest free online rider via Redis GEO, creates capacity-safe offers in PostgreSQL with zero double assignment, verifies HMAC-signed payment webhooks, streams live rider location + ETA over SSE, and answers customer order questions grounded in real data.

## Live Links
- **App URL:** _Updated upon deployment_
- **OpenAPI Docs:** `<LIVE_URL>/docs`
- **Health / Ready:** `<LIVE_URL>/health`, `<LIVE_URL>/ready`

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

## Verification & Simulation

```bash
npm run lint
npm run typecheck
npm run test:unit
npm run test:integration
npm run simulate -- --url=http://127.0.0.1:3000 --orders=300 --riders=100
```

## Documentation
- [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) — system design & walkthrough answers
- [docs/DECISIONS.md](./docs/DECISIONS.md) — design assumptions & trade-offs
- [docs/AI_USAGE.md](./docs/AI_USAGE.md) — transparent AI assistance log
- [docs/BUGS.md](./docs/BUGS.md) — bugs encountered and fixes

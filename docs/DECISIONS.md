# Architectural & Design Decisions

Recorded whenever a specification detail is ambiguous or a trade-off is chosen.

## 1. Runtime & Packages
- **Node.js LTS + TypeScript strict + Fastify 5 + Zod 3 + `fastify-type-provider-zod` 4**: One Zod schema drives runtime validation, TypeScript types, and OpenAPI 3.1 docs at `/docs`.
- **Raw parameterized SQL (`pg`) instead of an ORM**: Dispatch and payment flows require explicit `SELECT ... FOR UPDATE`, `FOR UPDATE SKIP LOCKED`, separate load-counting queries after acquiring rider locks, partial unique indexes, and explicit deadlock retry loops. Raw SQL keeps locking behavior transparent and auditable.
- **Password hashing with Node `crypto.scrypt` + random 16-byte salt + `timingSafeEqual`**: Strong memory-hard hashing with zero native addon issues across Windows, Linux, and Alpine Docker.
- **JWT signing with `jose` (HS256)**: Standards-compliant, minimal dependencies.
- **Single deployable with `ROLE=all|api|worker`**: Same image runs HTTP API, BullMQ workers, outbox publisher, reconciler, and offline sweeper, or can be split by setting `ROLE`.

## 2. Database Schema Decisions
- `users` stores `cuisine`, `prep_minutes`, `lat`, `lng`, `is_eval`, and `is_demo` to keep restaurant lookups join-free without extra tables.
- Monetary values are strictly integer paise in PostgreSQL (`price_paise`, `total_paise`). The HTTP API accepts and returns rupees rounded to 2 decimal places (`Math.round(rupees * 100)` on input, `paise / 100` on output).
- `offers_one_pending_per_order` partial unique index guarantees at most one `PENDING` offer per order even if two workers bypass application checks.

## 3. Payment Webhook Assumptions
- Repeated `webhook_events.id` returns `200 {"duplicate": true}` with zero side effects (idempotent replay handling).
- If `id` was already processed for an earlier payload with a different hash, it is still treated as a duplicate event ID without mutating orders.
- Amount verification accepts `data.amount` in rupees (matching `orders.total_paise / 100` with integer paise rounding). If `amount` mismatches or `order_id` does not exist, the transaction rolls back so the event ID is not poisoned.
- Payment arriving for an already `CANCELLED` order records `paid_at` and sets `refund_required = true` with an `order_events` entry.

## 4. Dispatch & Concurrency Decisions
- Lock ordering is strictly `orders` first, then `riders` (`FOR UPDATE SKIP LOCKED`) to prevent deadlocks. Transaction helper still retries PostgreSQL `40P01` (deadlock) and `40001` (serialization failure).
- Load count (`assigned orders in READY/PICKED_UP` + `unexpired PENDING offers`) always runs as a separate SQL statement **after** acquiring the rider row lock, so concurrent transactions see the committed state of the previous lock holder.
- Recently rejected/expired rider offers for the same order are skipped during the current dispatch pass unless no other candidate is available (prevents starvation when few riders exist while avoiding immediate re-offer loops).
- Surge-aware dispatch (bonus): when waiting READY unassigned orders exceed free riders, the worker widens search radius in steps up to `DISPATCH_MAX_RADIUS_M` and prioritizes oldest orders first.
- Route-aware batching (bonus): when `BATCHING_ENABLED=true`, `dispatch.batching.ts` checks eligibility for riders already carrying a `READY` order (same restaurant or within 500 m, dropoffs within 1.5 km, added detour at most 1.8 km) while still strictly respecting rider capacity via `FOR UPDATE SKIP LOCKED` and separate load counting. Batching metadata (`batched`, `batched_with_order_id`, `added_detour_m`) is recorded in `order_events`.

## 5. Eval Actors & Pricing
- Client-supplied item prices in `POST /api/orders` are honored **only** when the target restaurant has `is_eval = true` (or when `menuItemId` is omitted for eval restaurants). For standard restaurants, `menuItemId` is required and prices always come from `menu_items.price_paise`.
- `POST /api/eval/actors` and `/api/eval/*` return `404` unless `EVAL_HOOKS=true`.

## 6. SSE Auth & Tracking
- Browsers cannot set `Authorization` headers on native `EventSource`. Instead of putting JWTs in query strings, the React app uses a `fetch`-based SSE stream reader sending `Authorization: Bearer <token>`.
- SSE handler subscribes to the Redis pub/sub channel **before** reading and sending the PostgreSQL snapshot so no transition or ping is lost between snapshot and subscribe.

## 7. AI Support Grounding
- Delay reason (`ON_TIME`, `PAYMENT_PENDING`, `RESTAURANT_NOT_ACCEPTING`, `KITCHEN_DELAY`, `NO_RIDER_AVAILABLE`, `PICKUP_DELAY`, `TRAVEL_DELAY`, `NOT_APPLICABLE`) is computed deterministically in code before any LLM call.
- LLM receives only tool-fetched facts bound to the authenticated, owned `order_id` and is asked to phrase a concise explanation in strict JSON. Any output contradicting status, ETA, or delay reason is rejected and replaced by the deterministic template.

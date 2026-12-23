# Tomato Live — Architecture & Walkthrough Guide

```mermaid
flowchart LR
  C["Customer / Restaurant / Admin (React + Vite)"] -->|HTTP + JWT| API["Fastify API"]
  R["Rider App"] -->|"Location ping (204)"| API
  API -->|"Redis pipeline: GEOADD / ZADD / HSET"| REDIS[("Redis")]
  API -->|"Transactions + FOR UPDATE"| PG[("PostgreSQL")]
  PG -->|"outbox table"| PUB["Outbox Publisher"]
  PUB -->|"BullMQ job"| W["Dispatch & Expiry Workers"]
  W -->|"GEOSEARCH + lock order -> rider"| PG
  W -->|"delayed expire job"| REDIS
  PUB -->|"Redis pub/sub"| SSE["SSE Gateway (/track)"]
  SSE -->|"status / location / eta"| C
```

## Walkthrough Answers (Matching Actual Code)

### 1. How is double assignment prevented, and what does each lock or index protect?
- **`orders` row lock (`SELECT ... FOR UPDATE`)**: Both the dispatch worker (`dispatchOrder`) and offer acceptance (`acceptOffer`) lock the order row first, enforcing one global lock order (`order -> rider`) to prevent deadlocks.
- **Partial unique index (`offers_one_pending_per_order` on `offers(order_id) WHERE state = 'PENDING'`)**: Hard database guarantee that even two parallel workers can never insert two live `PENDING` offers for the same order.
- **Rider row lock (`SELECT ... FOR UPDATE SKIP LOCKED`) + separate load query**: Workers skip contended riders and count `active assigned orders (READY|PICKED_UP) + unexpired PENDING offers` in a separate SQL statement **after** acquiring the lock, ensuring capacity is never exceeded under parallel dispatch.
- **Unique `(customer_id, idempotency_key)`**: Prevents duplicate orders under concurrent identical checkout retries.

### 2. What happens when a rider accepts after the timeout?
`acceptOffer` re-reads the offer under the order row lock using the **database clock** (`expires_at > now()`). If the offer has already expired, been cancelled, or belongs to a different rider/assigned order, it updates the stale offer to `EXPIRED` and returns `409 OFFER_EXPIRED`. If the winning rider repeats the exact accept call, it returns `200` idempotently.

### 3. How do location writes scale?
Location pings (`POST /api/riders/:id/location`) perform **zero PostgreSQL writes**. Each ping runs one Redis pipeline (`GEOADD riders:geo`, `ZADD riders:seen`, `HSET rider:meta:<id>`, `SMEMBERS rider:active_orders:<id>`) and returns `204`.
At 10,000 riders pinging every 5 s (2,000 pings/sec), Redis handles this on a single shard; beyond that, partition `riders:geo` by city zone/geohash prefix and shard Redis across zones.

### 4. What if Redis or the worker crashes?
PostgreSQL is the source of truth. The `READY` status transaction writes an `outbox` row atomically. A periodic **reconciler** (`reconcileStrandedOrders`) expires overdue `PENDING` offers using Postgres time and re-enqueues any `READY` unassigned order lacking an unexpired `PENDING` offer. Both dispatch jobs and expiry jobs are fully idempotent.

### 5. Why SSE rather than WebSocket?
Order tracking is strictly server-to-client (`status`, `location`, `eta`). SSE runs over standard HTTP/1.1 or HTTP/2, works seamlessly through proxies (with `X-Accel-Buffering: no`), supports clean reconnection via re-sending a snapshot after subscribing first, and avoids WebSocket upgrade complexity. Browser clients use a `fetch`-based SSE reader to send `Authorization: Bearer <token>` without putting JWTs in URLs.

### 6. How is the AI stopped from inventing a status?
1. Ownership is checked **before** any tool or LLM call.
2. Tools (`get_order_status`, `get_order_timeline`, `get_rider_position`) are bound server-side to the requested `order_id`.
3. Delay reason is computed by deterministic rules in `support.delays.ts`, never by the model.
4. When an LLM is configured, its JSON response is validated against authoritative facts (`claimed_status`, `claimed_delay_reason`, and status regex checks); any contradiction is rejected and replaced by a deterministic template.
5. Missing API keys, timeouts, or errors automatically fall back to the template response.

### 7. Real bugs & AI usage
See [BUGS.md](./BUGS.md) and [AI_USAGE.md](./AI_USAGE.md).

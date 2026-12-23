# Bugs & Fixes Log

Real bugs encountered while building and testing Tomato Live, root causes, and fixes.

## 1. Fastify 5 `FastifyInstance` Logger Type Mismatch (`apps/server/src/app.ts`)
- **Symptom:** `tsc` failed with `Property 'msgPrefix' is missing in type 'FastifyBaseLogger' but required in type 'BaseLogger'`.
- **Root cause:** Passing a Pino `Logger` instance via `Fastify({ loggerInstance: logger })` changes the inferred `FastifyInstance` logger generic from `FastifyBaseLogger` to `pino.Logger`.
- **Fix:** Explicitly typed `AppContext.app` as `FastifyInstance<RawServerDefault, IncomingMessage, ServerResponse, Logger>`.
- **Verified:** `npm run typecheck && npm run build:server` exited with code 0.

## 2. Outbox Publisher Nested Pool Checkout (`apps/server/src/modules/dispatch/dispatch.worker.ts`)
- **Symptom (found in audit):** `drainOutboxBatch` held an open PostgreSQL transaction (`FOR UPDATE SKIP LOCKED`) while calling `trackingService.publishTrackingUpdate`, which checks out a second connection from the same pool. Under heavy load, this can exhaust the pool and deadlock.
- **Fix:** Claim outbox rows in a short transaction (incrementing `attempts`), release the DB client first, publish to BullMQ/Redis outside the transaction, and then mark `published_at = now()`.

## 3. SSE CORS Origin Reflection (`apps/server/src/modules/tracking/tracking.routes.ts`)
- **Symptom (found in audit):** Hijacked SSE response echoed arbitrary `request.headers.origin` in `Access-Control-Allow-Origin` even in production.
- **Fix:** Check `request.headers.origin` against the configured `CORS_ORIGIN` allowlist (allowing `*` only when explicitly configured or outside production) and emit `Vary: Origin`.

## 4. Deprecated Default Gemini Model (`apps/server/src/modules/support/support.service.ts`)
- **Symptom (found testing live):** After configuring `LLM_PROVIDER=gemini` with `gemini-2.0-flash`, `POST /api/support/ask` gracefully fell back to `source: "template"`. Probing the API returned HTTP `404` stating `gemini-2.0-flash` and `gemini-2.5-flash` are no longer available to new users.
- **Fix:** Updated the default model and Railway `LLM_MODEL` to `gemini-3.5-flash-lite`, which responds with HTTP `200` and strict JSON matching `llmAnswerSchema`.
- **Verified:** Live `POST /api/support/ask` on Railway returned `source: "llm"`.

## 5. Dispatch Queue Retry Storm Under Backlog (`dispatch.service.ts`, `dispatch.worker.ts`, `queues.ts`)
- **Symptom (audit report, 23 Dec 2026):** Live offer latency regressed from `p50 = 381 ms / p95 = 855 ms` (clean DB) to `p50 = 11,836 ms / p95 = 17,656 ms` (10 s first offer, one > 15 s timeout). `GET /api/ops/overview` revealed **`reconciler_reenqueued: 3369`** for only **8** dead unassignable `READY` orders (`NO_RIDER_AVAILABLE`).
- **Root causes:**
  1. `reconcileStrandedOrders()` used a unique per-second `jobId` (`reconcile-${orderId}-${sec}`) and reset `attempt: 0`, defeating BullMQ deduplication.
  2. When `dispatchOrder()` returned `no_candidate`, the worker spawned a new child job with a unique `Date.now()` `jobId`, creating an unbounded branching retry storm competing in the same FIFO queue ahead of fresh `READY` orders.
  3. `drainOutboxBatch()` published sequentially on a 500 ms timer without an immediate post-commit wake-up.
  4. `dispatchOrder()` did not log `ready_to_offer_ms`, `queue_wait_ms`, `tx_ms`, or `attempt`.
- **Fix (without weakening any lock, unique index, or capacity check):**
  - Enforced one deterministic BullMQ `jobId` (`dispatch-${orderId}`) per order across outbox, expiry, and reconciler.
  - Replaced child retry spawning with BullMQ `job.updateData()` + `job.changePriority()` + `job.moveToDelayed()` (`DelayedError`) and capped exponential backoff (`1s → 2s → 4s → 8s → 16s → 32s → 60s`).
  - Added BullMQ priority (`fresh: 1`, `retry: 10`) so backlog orders never sit ahead of new `READY` orders.
  - Made `reconcileStrandedOrders()` check existing job state and skip any order that already has a `waiting`, `active`, `delayed`, or `prioritized` job.
  - Added immediate post-commit `wakeOutbox()` trigger and parallelized outbox publishing (`Promise.allSettled`), raised worker concurrency (`20` dispatch / `16` expiry), and cached surge counts for 2 s.
  - Added structured timing logs (`ready_to_offer_ms`, `queue_wait_ms`, `tx_ms`, `attempt`, `radius_m`, `candidates_checked`).
  - Added backlog unit tests (`tests/unit/dispatch-backoff.test.ts`) and integration backlog latency test (`tests/integration/api-e2e.test.ts`).
- **Verified live:** Fresh `READY` order behind 9 unassignable backlog orders dropped from **`p50 = 11,836 ms`** to **`68 ms` server-side** (`636 ms` round-trip India ↔ Amsterdam), with **`reconciler_reenqueued = 8`** (1 per dead order, zero retry storm).

## 6. OpenAPI `/docs/json` 500 With Raw JSON Schema (`apps/server/src/modules/payments/payments.routes.ts`)
- **Symptom:** Adding plain JSON Schema objects to `/api/payments/webhook` caused `fastify-type-provider-zod`'s `jsonSchemaTransform` to throw HTTP `500` on `GET /docs/json`.
- **Fix:** Switched `/api/payments/webhook` to reuse Zod `paymentWebhookSchema` + `webhookResponseSchema` while keeping the pass-through `validatorCompiler` so raw-byte HMAC verification stays intact.
- **Verified:** `GET /docs/json` returned HTTP `200` with full request & response schemas across all required endpoints (`18/25` routes).

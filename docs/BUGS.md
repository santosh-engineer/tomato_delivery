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

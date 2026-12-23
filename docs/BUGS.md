# Bugs & Fixes Log

Real bugs encountered while building and testing Tomato Live, root causes, and fixes.

## 1. Fastify 5 `FastifyInstance` Logger Type Mismatch (`apps/server/src/app.ts`)
- **Symptom:** `tsc` failed with `Property 'msgPrefix' is missing in type 'FastifyBaseLogger' but required in type 'BaseLogger'`.
- **Root cause:** Passing a Pino `Logger` instance via `Fastify({ loggerInstance: logger })` changes the inferred `FastifyInstance` logger generic from `FastifyBaseLogger` to `pino.Logger`.
- **Fix:** Explicitly typed `AppContext.app` as `FastifyInstance<RawServerDefault, IncomingMessage, ServerResponse, Logger>`.
- **Verified:** `npm run typecheck && npm run build:server` exited with code 0.

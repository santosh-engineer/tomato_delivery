# AI Usage Log

Honest log of where AI assisted during development, what was verified by running tests/commands, and what requires author review before walkthrough.

| Date | Phase | Tool / Area | What AI Generated | How Verified |
|---|---|---|---|---|
| 2026-12-23 | Phase 1–7 | Full-stack monorepo | `.gitignore`, `.env.example`, Docker/CI, `001_initial_schema.sql`, Fastify 5 API (9 modules + BullMQ dispatch worker + reconciler + sweeper), React + Vite + Tailwind + Leaflet frontend, `demo-seed.ts`, `seed.ts`, `simulate.ts`, unit + integration tests, docs | `eslint` (0 errors), `typecheck` (0 errors), `vite build` + `tsc` (0 errors), `vitest run tests/unit` (4/4 files, 13/13 passed). |
| 2026-12-23 | Phase 8 | Audit, Deploy & Live Simulation | Fixed `AppContext.app` Pino logger type, moved outbox publishing outside DB tx, enforced SSE CORS allowlist; deployed `tomato-live` + Postgres + Redis on Railway; ran live contract checks and 300-order / 100-rider simulation | Live `/health`, `/ready`, `/docs/`, `/`, contract smoke script, and `simulate.ts` (300/300 accepted, 433 double-accept replays, 0 ping errors, 0 violations, `p50=1188ms`, `p95=5027ms`). |
| 2026-12-23 | Phase 9 | Live AI, Map Tiles & Bonus Batching | Updated default Gemini model to `gemini-3.5-flash-lite`, removed API Docs header link, switched map tiles from OSM to CARTO + Esri fallback, implemented route-aware order batching (`dispatch.batching.ts`) with unit tests | Live `source: "llm"` verified, live bundle verified (`cartocdn: true`, `openstreetmap: false`, `API Docs: false`), `tests/unit` 5/5 (19/19), live batching (`batched: true`, `added_detour_m: 246`), live SSE (`status`, `location`, `eta`), and 100-order regression simulation (0 violations). |

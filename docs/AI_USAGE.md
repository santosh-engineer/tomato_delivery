# AI Usage Log

Honest log of where AI assisted during development, what was verified by running tests/commands, and what requires author review before walkthrough.

| Date | Phase | Tool / Area | What AI Generated | How Verified |
|---|---|---|---|---|
| 2026-12-23 | Phase 1–7 | Full-stack monorepo | `.gitignore`, `.env.example`, Docker/CI, `001_initial_schema.sql`, Fastify 5 API (9 modules + BullMQ dispatch worker + reconciler + sweeper), React + Vite + Tailwind + Leaflet frontend, `seed.ts`, `simulate.ts`, unit + integration test suites, docs | `eslint` (0 errors), `typecheck` (0 errors), `vite build` + `tsc` (0 errors), `vitest run tests/unit` (4/4 files, 13/13 passed). Real Postgres/Redis integration tests and 300-order live simulation running next. |

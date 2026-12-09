# Project memory

## Product intent & audience

- App includes a "Nexus Map" page showing student logins/seats in real time on a seating map, fed by a sync worker scraping Zone01 seats.
- Realtime pipeline: sync endpoint → pub/sub bridge → GraphQL websocket → map page; has a 15-second HTTP fallback polling when live updates fail.

## Brand personality & voice

- Internal/admin-style tooling ("Nexus Map", seat tracking, "Live" indicator); voice is technical and status-oriented.

## Visual design & UX direction

- Map page includes a live status badge ("Live" green when connected; shows "Connecting..."/"Reconnecting..." otherwise) and uses a 15s fallback refresh.
- Squad card component includes a language badge with an icon (typed as React `ElementType` — newer React types require a tighter type for `className`).

## Decisions, constraints & rationale

- Vite + React, TypeScript backend (`server/*.ts`), Vitest via Node's built-in test runner for `api/` and server tests; tests exist for the nexus-map websocket pipeline (10 passing).
- Dev startup loads backend via Vite's module loader (`server/boot.ts`); websocket must be attached through the same loader (not a raw Node import of `.js`) to avoid a nonexistent-file silent failure and duplicated module instances of the sync/update-listener registry. All entry points must share one module copy.
- Fixed unrelated pre-existing type error (language icon type) to keep typecheck/build green.
- Env vars required for real data delivery: `ZONE01_COOKIE`, `MAP_SYNC_SECRET`; tests run without a `.env`.

## Open questions & assumptions

- Dev server wasn't run end-to-end in-session; need manual confirmation that the green "Live" badge appears on the Nexus Map page.
- Production websocket wiring (outside dev/Vite config) unverified.
- GraphQL subscriptions and the sync engine were assumed correct and left unchanged.
# Verishift

Tells what AI companies change on their own websites (prices, plans, limits, features, AI models, support, announcements, direction) and reports only verified changes, each with proof (before/after snapshot, exact numbers, source link).

## How to work
- Stack: TypeScript strict, pnpm workspace (`apps/worker`, `apps/web`, `packages/core`, `packages/db`), Cloudflare Workers (cron), Neon Postgres + Drizzle, Next.js as static files on Cloudflare, Vitest.
- Libraries: only those approved in `docs/adr/001-stack.md`, at the pinned versions in `pnpm-workspace.yaml`. Ask before adding anything else.
- Free tiers only. Limits come from the vendors' own pages (see ADR-001), never from memory.

## Rules
- Never run `drizzle-kit push`. Schema changes go through `drizzle-kit generate` (review the SQL) and then `migrate`.
- Never render scraped HTML. Show it as escaped text or a text diff.
- Every bug fix gets a test that fails before the fix.
- Secrets live only in `.dev.vars` and `.env*.local`, which are gitignored. Run `git status` before every commit. If a connection string or key shows up, stop.
- `packages/core` has no Cloudflare-specific code, so it can run on Lambda later.
- Timestamps are `timestamptz`.
- Neon region: AWS Europe Central 1 (Frankfurt).
- No AI attribution lines in commits or PRs.

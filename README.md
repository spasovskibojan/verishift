# Verishift

Shows what AI companies change on their own pricing pages: prices, plans, limits, features and AI models. Every change comes with its proof.

**Live:** https://app.verishift.workers.dev · [Numbers for each day](https://app.verishift.workers.dev/status)

## The problem

AI companies change their plans and limits all the time, and often nobody announces it. Tools that watch pages report every difference, so the few that matter get lost between moved buttons, new ratings and A/B tests.

## How it works

```mermaid
flowchart LR
  P[Pricing page] --> C[Clean the text] --> D{Different?}
  D -- yes --> R[Second check, 30 min later]
  R -- gone --> N[Noise]
  R -- still there --> J{Do the rules call it important?}
  J -- no --> N
  J -- yes --> A[Alert] --> S{Does a summary hold up against both versions?}
  S -- no --> N
  S -- yes --> W[Website]
```

1. **Read.** A run starts every 30 minutes on Cloudflare Workers and checks the pages that are due, each about four times a day. It follows robots.txt and [stops when a site asks](docs/bot.md).
2. **Clean.** Menus, counters, dates and cookie banners are ignored, so only text with a meaning is compared.
3. **Confirm.** A difference counts only when a second check, 30 minutes later, sees it too.
4. **Judge.** Plain rules, without AI, decide whether it matters. A price change is claimed only when both prices belong to the same plan and the same billing period.
5. **Publish.** An important change goes on the website once its summary has been checked against both versions of the page. This step is still done by hand. The page of a change shows the summary with the old and the new lines, the times and a link to the source.

Changes from before the first check come from the [Common Crawl](https://commoncrawl.org) archive.

## Numbers

Measured from 24 December 2026 to 1 January 2027:

| | |
|---|---|
| Page checks | 1,068, none failed |
| Runs | 407, none failed |
| Published changes (on 2 January) | 122 at 27 of the 28 companies: 6 seen live, 116 from the archive |
| Left out as noise (on 2 January) | 6 of 12 confirmed live differences: 3 by the rules, 3 when the summary was checked |
| Cost | 0, everything runs on free plans |

## Built with

TypeScript, Cloudflare Workers and Durable Objects, Neon Postgres with Drizzle, Next.js as static files, Vitest.

| Folder | What is in it |
|---|---|
| `packages/core` | Fetching, cleaning, comparing and the rules. No Cloudflare code |
| `packages/db` | Schema, migrations and queries |
| `apps/worker` | The engine that checks the pages and sends the alerts |
| `apps/web` | The website |

Why it is built this way: [stack and limits](docs/adr/001-stack.md), [Postgres as the queue](docs/adr/002-postgres-queue.md), [security](docs/adr/003-fetch-security.md).

## Run the checks

Needs Node 24 and pnpm.

```
pnpm install
pnpm typecheck
pnpm test
```

The database tests are skipped without a development database.

## License

[AGPL-3.0](LICENSE). Verishift is not affiliated with the companies it follows.

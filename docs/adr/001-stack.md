# ADR-001: Stack and free-tier limits

Status: Accepted (27 Dec 2026). All limits were read again on the vendors' pages on 27 Dec 2026, and no value had changed. Rows with an older date come from a dashboard or a test of our own.

## Context
Verishift runs on free tiers only: no card, no custom domain (`*.workers.dev`).
The architecture is sized to the vendor limits below; vendors change them, so each row has a source and a date.

## Options
| Part | Chosen | Rejected, and why |
|---|---|---|
| Scheduler and checks | Cloudflare Workers with Durable Objects | GitHub Actions: its schedule can be late or dropped, and its terms forbid running a service. A plain Worker: 10 ms of CPU, a check needs 22–70 |
| Database | Neon Postgres | D1: a second kind of database next to the one the website needs |
| Raw pages | Workers KV | R2: needs a card |
| Queue for alerts | A table in Postgres | Cloudflare Queues: a change and its message could not be saved in one transaction |
| Alerts | Telegram | Email: without a domain it reaches only the owner |
| Website | Static files on Cloudflare, built by Next.js | Vercel Hobby: non-commercial use only, one more vendor. Next.js rendered on request on Cloudflare: 12–21 ms of CPU, up to 227 on a cold start, and the limit is 10 (measured 27 Dec) |

## Decision
TypeScript everywhere. A cron starts one run every 30 minutes, the run checks up to 8 due pages in Durable Objects, and Postgres holds every result and every alert that has to be sent. The details and their reasons are below.

## Limits

| Service | Limit | Value | Source | Checked |
|---|---|---|---|---|
| Workers Free | CPU per HTTP request | 10 ms | https://developers.cloudflare.com/workers/platform/limits/ | 2026-12-27 |
| Workers Free | CPU per Cron Trigger | 10 ms | https://developers.cloudflare.com/workers/platform/limits/ | 2026-12-27 |
| Workers Free | Cron wall time | 15 min | https://developers.cloudflare.com/workers/platform/limits/ | 2026-12-27 |
| Workers Free | Subrequests per invocation | 50 (each redirect hop counts) | https://developers.cloudflare.com/workers/platform/limits/ | 2026-12-27 |
| Workers Free | Subrequests to internal services (KV, R2) | 1,000 | https://developers.cloudflare.com/workers/platform/limits/ | 2026-12-27 |
| Workers Free | Cron Triggers per account | 5 | https://developers.cloudflare.com/workers/platform/limits/ | 2026-12-27 |
| Workers Free | Requests per day | 100,000 (reset 00:00 UTC) | https://developers.cloudflare.com/workers/platform/limits/ | 2026-12-27 |
| Workers Free | Worker size | 64 MiB uncompressed, no compressed limit | https://developers.cloudflare.com/workers/platform/limits/ | 2026-12-27 |
| Workers Free | Memory per isolate | 128 MB | https://developers.cloudflare.com/workers/platform/limits/ | 2026-12-27 |
| Workers | CPU limits in `wrangler dev` | not enforced locally; local timers don't reflect production CPU | https://developers.cloudflare.com/workers/observability/dev-tools/cpu-usage/ | 2026-12-21 |
| Workers | Service binding call | counts as a subrequest; max 32 Worker invocations per request; own CPU budget of 10 ms per call (measured, see below) | https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/ | 2026-12-27 |
| Durable Objects | CPU per request | 30 s by default, but the same page says that they have "the same per invocation CPU limits as any Workers do", which is 10 ms on Free (measured, see below) | https://developers.cloudflare.com/durable-objects/platform/limits/ | 2026-12-27 |
| Durable Objects Free | Requests / duration per day | 100,000 / 13,000 GB-s (128 MB per active second); over it, calls may fail until 00:00 UTC | https://developers.cloudflare.com/durable-objects/platform/pricing/ | 2026-12-27 |
| Durable Objects Free | Storage backend | SQLite only (`new_sqlite_classes`) | https://developers.cloudflare.com/durable-objects/platform/limits/ | 2026-12-27 |
| Workers Free | Static assets | requests free and unlimited; 20,000 files per version, 25 MiB each | https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/ | 2026-12-27 |
| Workers Free | `_headers` file | 100 rules, 2,000 characters per line | https://developers.cloudflare.com/workers/static-assets/headers/ | 2026-12-27 |
| Workers Builds Free | Builds | 3,000 minutes a month, 1 at a time, 20 min each; deploy hooks 10 a minute per Worker | https://developers.cloudflare.com/workers/ci-cd/builds/limits-and-pricing/ | 2026-12-27 |
| Workers | `workers.dev` | "intended for personal or hobby projects that aren't business-critical" | https://developers.cloudflare.com/workers/configuration/routing/workers-dev/ | 2026-12-27 |
| Workers | Cron day-of-week | 1 = Sunday … 7 = Saturday; `MON` names supported; UTC | https://developers.cloudflare.com/workers/configuration/cron-triggers/ | 2026-12-27 |
| R2 | Free usage | 10 GB-month, 1M Class A, 10M Class B per month | https://developers.cloudflare.com/r2/pricing/ | 2026-12-27 |
| R2 | Card to enable | required: "Activate R2" opens a checkout that asks for a card, Apple/Google Pay or PayPal ($0/month) | https://dash.cloudflare.com/?to=/:account/r2/overview | 2026-12-21 |
| Workers KV Free | Reads / writes per day | 100,000 / 1,000 | https://developers.cloudflare.com/kv/platform/limits/ | 2026-12-27 |
| Workers KV Free | Value size / storage | 25 MiB / 1 GB | https://developers.cloudflare.com/kv/platform/limits/ | 2026-12-27 |
| Workers KV Free | Deletes / lists per day | 1,000 / 1,000 | https://developers.cloudflare.com/kv/platform/pricing/ | 2026-12-27 |
| Workers KV Free | Writes to the same key | 1 per second | https://developers.cloudflare.com/kv/platform/limits/ | 2026-12-27 |
| Workers KV Free | Key size | 512 bytes | https://developers.cloudflare.com/kv/platform/limits/ | 2026-12-27 |
| Workers KV Free | Over a daily limit | further operations of that type fail with an error until 00:00 UTC | https://developers.cloudflare.com/kv/platform/pricing/ | 2026-12-27 |
| Workers AI | Free allocation | 10,000 neurons/day; over it, calls fail | https://developers.cloudflare.com/workers-ai/platform/pricing/ | 2026-12-27 |
| Workers AI | llama-3.3-70b-instruct-fp8-fast | 26,668 in / 204,805 out neurons per M tokens | https://developers.cloudflare.com/workers-ai/platform/pricing/ | 2026-12-27 |
| Workers AI | JSON mode | `response_format` json_object/json_schema; schema not guaranteed; no streaming | https://developers.cloudflare.com/workers-ai/features/json-mode/ | 2026-12-27 |
| Groq Free | Rate limits (openai/gpt-oss-20b, gpt-oss-120b) | 10 RPM, 100 RPD, 8K TPM, 200K TPD (org base limits, console) | https://console.groq.com/settings/limits | 2026-12-21 |
| Groq Free | Card for free use | not required | https://console.groq.com/settings/billing | 2026-12-21 |
| Queues Free | Operations | 10,000/day (write + read + delete ≈ 3 per message, per 64 KB) | https://developers.cloudflare.com/queues/platform/pricing/ | 2026-12-27 |
| Queues Free | Queues / retention | 10,000 per account / 24 h, not configurable | https://developers.cloudflare.com/queues/platform/pricing/ | 2026-12-27 |
| Queues Free | Available without card | yes (test queue created in dashboard) | https://dash.cloudflare.com/?to=/:account/workers/queues | 2026-12-21 |
| Neon Free | Compute | 100 CU-hours per project per month; exhausted = compute suspended until next period | https://neon.com/docs/introduction/plans | 2026-12-27 |
| Neon Free | Projects / branches | 100 projects / 10 branches per project | https://neon.com/docs/introduction/plans | 2026-12-27 |
| Neon Free | Storage | 1 GB per project, 20 GB account | https://neon.com/docs/introduction/plans | 2026-12-27 |
| Neon Free | Max compute | 2 CU | https://neon.com/docs/introduction/plans | 2026-12-27 |
| Neon Free | Scale to zero | after 5 min idle; cannot be disabled | https://neon.com/docs/introduction/plans | 2026-12-27 |
| Neon Free | Restore window / snapshots | 6 h (up to 1 GB of changes) / 1 manual, no scheduled backups | https://neon.com/docs/introduction/plans | 2026-12-27 |
| Neon Free | Egress | 5 GB per project per month; over it the compute is suspended too | https://neon.com/docs/introduction/plans | 2026-12-27 |
| Neon | Region | `aws-eu-central-1` (Frankfurt) available | https://neon.com/docs/introduction/regions | 2026-12-27 |
| Neon | Serverless driver (HTTP) | each query = one fetch; non-interactive `sql.transaction` only | https://neon.com/docs/serverless/serverless-driver | 2026-12-27 |
| Vercel Hobby | Use | "personal or non-commercial use" only (ToS §4) | https://vercel.com/legal/terms | 2026-12-27 |
| Resend Free | Quota | 100/day, 3,000/month, 10 req/s | https://resend.com/docs/knowledge-base/account-quotas-and-limits | 2026-12-27 |
| Resend | Without verified domain | `resend.dev` sends only to the account owner's address | https://resend.com/docs/knowledge-base/403-error-resend-dev-domain | 2026-12-27 |
| Turnstile | Hostnames | any site, no proxy needed; a hostname covers its subdomains, no wildcards, 10 per widget (Free) | https://developers.cloudflare.com/turnstile/concepts/hostname-management/ | 2026-12-27 |
| Telegram Bot API | Rate | 1 msg/s per chat, 20/min per group, ~30/s bulk | https://core.telegram.org/bots/faq | 2026-12-27 |
| GitHub Actions | Public repos | standard runners free | https://docs.github.com/en/billing/concepts/product-billing/github-actions | 2026-12-27 |
| GitHub Actions | Schedule | may be delayed or dropped; min 5 min; disabled after 60 days without activity (public repo) | https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows | 2026-12-27 |
| GitHub Pages | Limits | 1 GB site, 100 GB/month soft, no commercial hosting | https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits | 2026-12-27 |
| Wayback CDX (not used: old copies come from Common Crawl, decided 28 Dec) | Params | `from=`/`to=` 1–14 digits, `collapse=digest` (adjacent), `filter=statuscode:200`, `output=json` | https://github.com/internetarchive/wayback/blob/master/wayback-cdx-server/README.md | 2026-12-27 |
| Wayback CDX (not used) | Rate limit | no official number: unverified (client library cites 24 searches/min) | https://wayback.readthedocs.io/en/latest/release-history.html | 2026-12-21 |
| UptimeRobot Free | Monitors | 50, 5-min interval, personal and commercial, no card | https://uptimerobot.com/pricing/ | 2026-12-27 |
| Healthchecks.io Hobbyist | Checks | 20 | https://healthchecks.io/pricing/ | 2026-12-27 |

## Measured: CPU per page check on Workers Free (24 Dec 2026)
A throwaway Worker downloaded, cleaned, checked and fingerprinted the five heaviest pages (Synthesia, Zapier, Papermark, GitHub Copilot, Clay). 10 rounds with a fresh deploy each; `cpuTime` as reported by Cloudflare (`wrangler tail`), in ms. Four of the 150 checks are missing from the log stream; all 150 succeeded.

| Way | Checks | Min | Median | p95 | Max |
|---|---|---|---|---|---|
| Normal call | 49 | 13 | 36 | 70 | 80 |
| Through `SELF` (service binding) | 47 | 13 | 32 | 56 | 70 |
| Durable Object, one per page | 50 | 23 | 45 | 70 | 86 |

- Every check is over 10 ms in all three ways. Local workerd showed 8–17 ms, so local numbers are not a guide.
- The Durable Object is slower because each one starts cold. All 50 were first runs.
- Downloading alone, without cleaning, takes 5–20 ms (2 runs per page).

The limit is enforced irregularly, so passing once proves nothing. The same CPU burn, outside and inside a Durable Object:

| Burn | Outside | Inside a Durable Object |
|---|---|---|
| about 50 to 3,000 ms | 24 of 27 calls stopped (`exceededCpu`, HTTP 503) | 0 of 43 stopped, up to 2,990 ms |

A Durable Object on the free plan gets far more than 10 ms. This is observed behaviour, not a documented promise for Free.

**Decision (24 Dec 2026):** the tick calls one Durable Object per page (`locationHint: "weur"`). A normal call and `SELF` are out. A check that crashes makes the run fail, but doesn't count against the page. If Cloudflare starts enforcing 10 ms here, the check moves to another runtime; `packages/core` has no Cloudflare code.

## Measured: first production runs (24 Dec 2026)
Four cron ticks on Workers Free, one first check for each of the 30 pages. `cpuTime` in ms, from `wrangler tail`.

| Part | Runs | Min | Median | p95 | Max |
|---|---|---|---|---|---|
| Page check (Durable Object) | 30 | 22 | 38 | 67 | 71 |
| Cron tick | 4 | 9 | 10–12 | – | 20 |

- Nothing was stopped: all 34 invocations ended with `ok`. All 30 sites answered the Worker and have a baseline.
- **Risk:** the cron tick has a 10 ms limit and two of four ticks were over it (12 and 20 ms). If a tick is stopped, its pages are free again after the 10-minute lease and the next tick closes its `runs` row as failed. **Decision (24 Dec 2026):** the tick runs in its own Durable Object (`Ticker`), and the cron only calls it.
- After the move to `Ticker` (16:00 tick, nothing due): the cron used under 1 ms and `Ticker` 20 ms, both `ok`.
- These are first checks, which also store the page.

Regular checks on 25 Dec 2026, nearly all with their first robots.txt request (24 checks of 23 pages, three runs):

| Part | Runs | Min | Median | p95 | Max |
|---|---|---|---|---|---|
| Page check (Durable Object) | 24 | 3 | 22 | 53 | 61 |
| Tick (Durable Object) | 3 | 10 | 18 | – | 29 |
| Cron | 3 | <1 | <1 | – | <1 |

- Largest pages: GitHub Copilot 61 ms, Zapier 53 ms, Synthesia 4 ms (it answered 304), Papermark 31 ms (27 Dec).
- The first two runs with alerts (27 Dec): the tick used 96 ms with 4 messages and 40 ms with one.
- Location: always western Europe (London, Amsterdam, Paris, Madrid, Marseille, Lisbon), but not always the same city. The outgoing address counts as US, so sites that choose prices by country may show us US prices.

## Alerts (27 Dec 2026)
- **An alert is saved in the same transaction as its event**, in the table `alerts`. So a change can't be confirmed without its alert, and a crash before sending loses nothing.
- **At least once.** A run reserves alerts for 5 minutes, sends for at most 3, and marks each one `sent` after Telegram's answer. If the answer is lost, the message is sent again: a rare double message is better than a lost one. Telegram has no way to rule out both.
- `dedupe_key` is unique, so an event has one alert however often its query runs.
- **The fingerprint of a page** ignores the order of its blocks, except inside the plans (cleaner version 3). It depends on `findPlans()`, so a change there needs a new `CANON_VERSION`. A system that heals itself was considered and rejected: it can't repair a change that it doesn't know it missed. Instead, every important case in the tests must also change the fingerprint.
- **Which changes:** everything in a plan (prices, limits, trials, discounts, features added, removed or moved), and offers elsewhere on the page. Buttons, ratings, countdowns, growing totals ("2.1m+ tickets resolved") and new orders outside price lists are saved with `changes.is_important = false`. When in doubt, the change is important.
- **Other alerts:** a page is no longer checked, is different on every check, or has no prices for the second time in a row; and a failed run with its reason, at most once a day. One crashed check makes a run fail, because crashes don't count against the page.
- **At night** (22:00–08:00 in Skopje) messages arrive without a sound.
- **The Monday digest** is written by the first run after 09:00 in Skopje, not by a second cron: a missed cron would lose a week, and UTC crons move by an hour in summer.
- **Scraped text** is sent as plain text without `parse_mode`, inside a code block, without invisible characters. The URL of a request to Telegram contains the token, so it is never logged, and traces are off.
- **Silence is also an alert.** Healthchecks.io gets a ping only when the run, the digest and the delivery worked and no alert is stuck. After 90 minutes without one it writes an email, also when Telegram or Cloudflare is the problem.
- **Requests:** a run sends at most 7 alerts. Normally one needs 3 requests, and 4 when Telegram refuses the text and saving the answer needs a second try. With the database queries, the digest, the ping and the calls to the 8 page objects that is at most 49. The limit is 50.
- **After a rollback** to a version without alerts (Cloudflare version 93cc9fcd or older), changes are confirmed without one. When the new version is back, run the last `INSERT` of `0002_add_alerts.sql` again with `ON CONFLICT (dedupe_key) DO NOTHING`.

## Consequences for the plan
- R2 needs a card (confirmed in the dashboard) → KV: raw HTML goes to KV only when `content_hash` is new or its HTML was already deleted (≤ 1,000 writes/day, 1 GB total), without gzip.
- Storage rule: Postgres keeps the clean text of every version. KV keeps the full HTML of the latest two versions per page, plus the baseline and any open candidate. The 30 pages average 450 KB (27 Dec), so 1 GB holds about 2,000. Imported history keeps only its text. D1, Neon, B2 and GitHub were considered and rejected on 21 Dec (second database, shared space, extra vendor, public content).
- Cleaner updates: when `CANON_VERSION` goes up, the next check cleans the baseline's stored HTML again and makes that the baseline, without a change row. So an update never looks like a change, and a real change is still found. Rolling back works the same way, but only to git commits from d7eac9e on: older ones would report every page as changed.
- A change counts only when the same new content is seen on two checks in a row, 30 min apart. Until then it is a `candidate`. A page that shows its baseline again closes it as `ab_flip`. Three different versions in a row make the page `unstable`: it stores nothing more and is tried again after 7 days. One recheck can't filter out a test that shows two versions at random: it lets half of them through. None of the 30 pages did that in the first 90 checks. If `ab_flip` rows appear, add a second recheck.
- Rechecks are claimed before all other pages. Otherwise a run with more than 8 due pages delays them by 30 min (seen on 25 Dec).
- Every result is saved only while the page still has the lease of that check, so a late or repeated check writes nothing. The exceptions are harmless: the new text of a baseline after a cleaner update, and the date of the last robots.txt check. One gap is known: when saving fails after the HTML went to KV, that HTML stays there unused.
- Failures: the next check comes after 6 h, then after 24 h, and the third failure in a row makes the page `dead`. 403 and 429 make it `blocked` and wait 24 h. A longer `Retry-After` is respected, up to 7 days. A forbidden page (robots.txt, read every 7 days; RFC 9309 recommends at most 24 h, so a new rule can be noticed up to a week late) is `dead` at once. When robots.txt can't be read, the last answer counts and the next check asks again. A redirect is not followed when the robots.txt of the new address forbids it (ADR-003).
- Crashes don't raise `fail_count`, and neither do timeouts when at least 3 pages were checked and none answered. Such a run is saved as `failed`. A check gets at most 60 s.
- Nothing revives a `dead` page by itself. After a person has looked at it: `UPDATE sources SET status = 'active', status_reason = NULL, fail_count = 0, next_check_at = now() WHERE id = <id>;`
- Pages up to 4 MB are read (2 MB until 24 Dec; Zapier is at 1.85 MB).
- `CLAIM_LIMIT` is 8, one Durable Object per page; one check needs at most 20 subrequests (6 for the page and 6 for robots.txt with redirects, 2 Neon calls, 1 KV write, up to 3 KV deletes, and 2 more after a cleaner update). Every redirect of the page adds a robots.txt check of up to 6, so the worst case is 50, the limit. None of the 30 pages redirected on 27 Dec.
- The cron runs every 30 min and starts one tick: it claims the due pages, awaits one Durable Object call per page, saves all unchanged and all failed pages in one query each, and sends the pending alerts. That allows 384 checks a day; the 30 pages and our test page need 124. A 15-min cron would double the time Neon is awake.
- Separate Neon projects for dev and prod (each gets 100 CU-h), autoscaling capped at 0.25 CU.
- The site is built again after an important confirmed change and in both runs after 03:00 UTC, through a deploy hook. The cron handler calls it, because a run can already need 49 of its 50 requests. The address of the hook is its only protection, so it is a secret. Since 2 Jan 2027 a change is public only with a checked summary, so it appears with the first build after the summary is saved, not with the build that its confirmation starts. When the call at 03:30 UTC fails too, Healthchecks.io gets a failure. Visitors never wake Neon. Builds read the stored differences, not the full texts, and once per build process: at 5 GB a month the egress is the tightest limit.
- Neon used 4.46 CU-h in the first 74 hours, about 45 of 100 a month. Nearly all of it is the 5 minutes before it goes to sleep after each run.
- Resend sends only to your own address until a domain exists; subscriber email needs another sender.
- A domain comes before the first customer, because of the `workers.dev` rule above.
- The weekly email waits for a domain.
- Repo is public under AGPL-3.0 (decided 21 Dec): anyone running it as a service must publish their changes.

## Open checks
| Check | Owner | When |
|---|---|---|
| KV storage under 70% of 1 GB; if not, move raw pages to R2 (card) or D1 | Maintainer | weekly |
| Cron ticks stopped for CPU (`exceededCpu`) | Maintainer | weekly |
| Neon CU-h and egress; act at 70% | Maintainer | weekly |
| Alert rules: useless and missed alerts of two weeks | Maintainer | 9 Jan 2027 |
| New Cloudflare terms (from 15 Jan 2027): accept them if the dashboard asks | Maintainer | 15 Jan 2027 |

## Approved libraries
Approved on 2026-12-21. Versions checked on npm on 2026-12-27; no pinned version has a known vulnerability. Pin exact versions (`save-exact`). Install each package only when a task needs it, and re-check its version then.

| Package | Version | For | Note |
|---|---|---|---|
| typescript | 7.1.2 | All | Native (Go) compiler. If Next.js or drizzle-kit break on it, fall back to the latest 5.x |
| @types/node | 24.19.5 | Types for the database scripts | Approved 24 Dec. Dev only, same major as Node |
| @cloudflare/workers-types | 5.20261217.1 | Worker types | |
| wrangler | 4.176.0 | Worker dev + deploy | Needs Node ≥ 22.19 |
| vitest | 5.1.2 | Tests | |
| @cloudflare/vitest-plugin | 1.13.2 | Tests in the Workers runtime | Renamed from `@cloudflare/vitest-pool-workers` (deprecated); peer `vitest ^4.1 \|\| ^5` |
| drizzle-orm | 0.45.4 | Queries | Drizzle v1 is still a release candidate (`1.0.0-rc.6`, 27 Dec): stay on stable 0.x, import from `drizzle-orm/neon-http` |
| drizzle-kit | 0.31.11 | Migrations | Same: stable 0.x |
| @neondatabase/serverless | 1.2.2 | DB driver (HTTP + WebSocket Pool) | |
| zod | 4.6.7 | Validation | |
| fast-xml-parser | 5.12.2 | RSS/Atom | |
| @modelcontextprotocol/server | 2.6.0 | MCP endpoint | SDK v2 split into packages; replaces `@modelcontextprotocol/sdk` 1.x. `createMcpHandler()` is the stateless HTTP endpoint |
| next | 16.5.3 | Web | |
| react, react-dom | 19.3.1 | Web | |
| tailwindcss, @tailwindcss/postcss | 4.3.5 | Styling | The PostCSS plugin approved 27 Dec |
| @types/react, @types/react-dom | 19.3.4, 19.3.0 | Types for the website | Approved 27 Dec. Dev only |
| shadcn | 4.24.1 | UI components | CLI only (`pnpm dlx`), copies code into the repo; not a dependency |
| recharts | 3.11.3 | Charts | Not installed, no page needs a chart so far |
| better-auth | 1.7.32 | Login (February) | Not installed until February |

Runtime: Node 24 (local v24.22.3, `.nvmrc`), pnpm 12.30.1. No SDKs for Groq, Telegram or Resend: plain `fetch`. No ESLint: `typescript-eslint` doesn't support TypeScript 7 yet, so a test forbids `dangerouslySetInnerHTML`. No text diff library: the alerts already have one of their own.

# ADR-002: Postgres as the queue

Status: Accepted (2 Jan 2027). In use since 24 Dec 2026.

## Context
Two kinds of work have to wait for their turn: pages that are due for a check, and alerts that have to be sent.
Runs can overlap, crash in the middle or be stopped by the platform. No page may be checked twice at the same time, and no alert may get lost.

The amount is small: about 125 page checks and a few alerts a day.

## Options
| Option | Why, or why not |
|---|---|
| **Tables in Postgres** | Chosen. The result of a check and the alert about it are saved in one transaction |
| Cloudflare Queues | Free and enough, but a change and its message could not be saved together. A crash between the two loses an alert or sends one about nothing |
| Redis or a queue library | One more service to run and pay for, for 125 jobs a day |

## Decision
Both queues are rows in tables that exist anyway.

**Pages** (`sources`). `next_check_at` says when a page is due.
- A run claims up to 8 due pages in one statement with `FOR UPDATE SKIP LOCKED`, so a second run takes other pages and never waits.
- The claim is a lease: `lease_until` is 10 minutes ahead. A crashed run gives its pages back just by not renewing it.
- A result is saved only while the page still has the lease of that check. A late or repeated check saves no result.
- Rechecks go first, because a change has to be confirmed after 30 minutes.

**Alerts** (`alerts`).
- An alert is written in the same transaction as its event.
- `dedupe_key` is unique, so one event has one alert, however often its query runs.
- A run reserves alerts for 5 minutes and marks each one as sent after Telegram's answer. If the answer is lost, the message is sent again: a rare double message is better than a lost one.

## Consequences
- One database to back up and to look into. A stuck job is a row that a query can find.
- Nothing wakes a worker: work waits for the next run, at most 30 minutes. That is fine for pages that are read four times a day.
- Every run wakes the database. On the free plan that costs more than the queries do, so runs are not more frequent.
- Limits: 8 pages a run and 48 runs a day make 384 checks a day, and one page needs 4. At about 90 pages either the runs or the pages per run have to grow. Postgres is not the limit there, the number of requests that Cloudflare allows in one run is.

## Look at it again when
- work has to start within seconds instead of minutes, or
- another system outside this database has to read the same jobs.

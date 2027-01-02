# Bugs found

Every fixed bug has a test where one is possible, so it can't come back unnoticed. Mistakes in settings have none.

## An unchanged price was shown as changed (2 Jan 2027, review of the public pages)
- **Symptom:** "$6" stood before "$5, then $6", as if the price had gone down.
- **Cause:** two similar lines with different prices were paired, also when the old price was still in the new line.
- **Fix:** such lines are shown as removed and added (`packages/core/src/changed-lines.ts`). 1 of 1,379 shown pairs was affected.
- **Test:** `calls no price changed while the old one still stands in the new line`.

## A moved line break looked like a price change (31 Dec 2026, seen on the live site)
- **Symptom:** a company redesigned its page and kept its prices, but the site showed "Before $590 per workspace / year, After per workspace / year".
- **Cause:** lines were compared one by one. The old page had the price and its period on one line, the new one on two, with a "Popular" badge between them.
- **Fix:** neighbouring lines that make up one line of the other version are no change (`packages/core/src/line-breaks.ts`).
- **Tests:** `finds nothing when a price and its period are split into two lines` and the other tests of `moved line breaks`.
- **Still open:** reworded menu texts above the first heading can count as a change of the page.

## Prices under the wrong plan (29 Dec 2026, stress test)
- **Symptom:** none yet. The extractor read "$20" as the price of a free plan, and "Additional: starts at $1/month" as the price of a paid plan. A change of these numbers could have become a wrong claim.
- **Cause:** a price goes to the last plan name above it. The word "Additional" was missed because the page sticks it to the next word.
- **Fix:** a free plan never gets a price above zero, and the label also counts without a space (`packages/core/src/extract/facts.ts`).
- **Found by:** comparing the plan prices with the schema.org data of the same pages.
- **Tests:** `paid prices under a free plan`, `one paid price under a free plan`, `an add-on whose label sticks to its name`.

## The website was not published after a push (29 Dec 2026)
- **Symptom:** two builds on Cloudflare failed, while GitHub's CI was green. The site stayed on the version before.
- **Cause, most likely:** a speed test with an unrealistically big page took 2.5 of its 3 seconds on GitHub, and Cloudflare is slower. The build log was not read.
- **Fix:** a smaller page, the same limit. The next build passed.

## An import without its files deleted the history (29 Dec 2026, review)
- **Symptom:** none yet. Without the archive folder, the import would have removed every old change of a company, with the verdicts of a person, and called it a success.
- **Cause:** "no copies" was read as "no changes any more", and a rerun removes changes that are gone.
- **Fix:** the import stops when a company has no usable copy (`packages/db/scripts/import-history.ts`).
- **Test:** by hand, with the folder of one company moved away.

## A change could disappear behind capital letters (29 Dec 2026, review)
- **Symptom:** a feature that moved to another plan was not reported when its heading got capital letters at the same time. Two swapped limits under questions about prices were not reported either.
- **Cause:** the first fix for spelling was used in one of three places that compare headings, and a value lost the name of its price line everywhere, not only in plans.
- **Fix:** all three places use the same key, and the rule for price lines counts only in plans and tables (`packages/core/src/summarize-change.ts`, `page-sections.ts`).
- **Tests:** `a feature with new capital letters that moved to another plan`, `swapped values under two questions about prices`.

## Another spelling counted as a change (29 Dec 2026, old copies)
- **Symptom:** "$99per month" and "$99/mo", or a plan name in capital letters, were listed as a removed and an added line. A limit could get the price before it as its name, so it "changed" together with the price.
- **Cause:** lines were compared letter by letter, and every longer line could name the values after it.
- **Fix:** for comparing only, capital letters, the spaces around "/" and the ways to write "per month" are ignored, and a line with a price never names a value (`packages/core/src/page-sections.ts`). The fingerprints stay the same.
- **Tests:** `another way to write per month`, `capital letters`, `never names a value after a price`, `finds a plan again when its name has other capital letters`.

## The website build replaced the engine (29 Dec 2026, own setup)
- **Symptom:** after a push, the live engine had no code, no schedule handler and no secrets. No scheduled run was missed, because it was noticed and restored within three minutes.
- **Cause:** the repo was connected to the wrong Worker in the Cloudflare dashboard. Cloudflare deploys to the connected Worker, whatever the name in the config says.
- **Fix:** rollback to the last good version, a new deploy with all secrets, and the repo connected to the website only. A setup mistake, so there is no test; the config carries a warning (`apps/web/wrangler.toml`).

## A new build of the website showed old data (29 Dec 2026, review)
- **Symptom:** a second build on the same machine printed the data of the first one and asked the database nothing.
- **Cause:** Next.js keeps the answers of `fetch` in `.next/cache/fetch-cache`, also between builds, and the Neon driver uses `fetch`. `cache: "no-store"` is no way out, because a static export then fails.
- **Fix:** the `build` script deletes that folder first (`apps/web/package.json`), and the build cache at Cloudflare stays off.
- **Test:** by hand: build, change a name in the dev database, build again. The old script showed the old name, the new one the new name.

## The website hid changed lines without saying so (29 Dec 2026, review)
- **Symptom:** of 50 new lines the page showed 4 and "26 more". A change that only moved plans said "2 more places" without naming them.
- **Cause:** only the first 30 lines are compared, and the rest was not counted. Moved places had no text of their own.
- **Fix:** the count starts from all lines, moved places are named, and the page of a change shows every line (`apps/web/lib/timeline.ts`).
- **Tests:** `counts every line of a long list`, `counts the lines and the places that are left out`, `leaves nothing out`.

## robots.txt was not asked after a redirect (27 Dec 2026, review)
- **Symptom:** when an allowed page redirected to a forbidden address of the same site, we downloaded it. None of the 30 pages redirected on 27 Dec.
- **Cause:** only the address from our list was checked.
- **Fix:** the robots.txt of the new address is asked before every redirect (`packages/core/src/fetch.ts`, `apps/worker/src/check.ts`).
- **Test:** `never downloads the new address when the site forbids it`.

## A message could still lose half of a price change (27 Dec 2026, review)
- **Symptom:** the 12-line limit could show an old price without the new one, and a price at the end of a long line was cut off when many other words changed too.
- **Cause:** the limit counted single lines, and a long line was cut from its start.
- **Fix:** old and new lines stay together, and changed prices are kept when there is no room for every difference (`apps/worker/src/messages.ts`, `packages/core/src/changed-lines.ts`).
- **Tests:** `never shows an old price without the new one`, `shows a price at the end of a long line with many other changes`.

## A run could need 53 of 50 requests (27 Dec 2026, review)
- **Symptom:** none yet. With eight alerts that all need every retry, Cloudflare would stop the run.
- **Cause:** an alert was counted with 3 requests, but it can need 4.
- **Fix:** at most 7 alerts per run (`packages/db/src/alerts.ts`). The count is in ADR-001.
- **Test:** `keeps the worst run within Cloudflare's limit of requests`.

## A message could hide the price that changed (27 Dec 2026, review)
- **Symptom:** when many lines changed, only old lines were shown. In a long line only the first difference was visible.
- **Cause:** all old lines came before the new ones and the list was cut at 12. Lines were compared by their position.
- **Fix:** every old line stands next to the new one that is most like it, prices first, and long lines show only the changed words (`apps/worker/src/messages.ts`, `packages/core/src/changed-lines.ts`).
- **Tests:** `never hides a changed price behind many other lines`, `shows every difference of a long line`.

## Crashed checks looked like a good run (27 Dec 2026, review)
- **Symptom:** 7 of 8 checks could crash, and Healthchecks.io still heard that all is well.
- **Cause:** a run failed only when no page at all was checked.
- **Fix:** one crash makes the run fail (`apps/worker/src/tick.ts`).
- **Test:** `marks the run as failed when one check crashed, because nothing else shows it`.

## A feature could move to another plan unnoticed (27 Dec 2026, review)
- **Symptom:** a block that moved behind another plan, with nothing else changed, was not seen.
- **Cause:** the page fingerprint ignored the order of all blocks, because sites reshuffle footnotes and reviews.
- **Fix:** the order of the plans counts now (`packages/core/src/blocks.ts`, cleaner version 3). Two downloads of all 30 pages gave the same fingerprints.
- **Test:** `notices when a feature with its text moves to another plan`. Every important case of the alert rules must also change the fingerprint.

## The alert rules missed real changes (27 Dec 2026, review before the release)
- **Symptom:** 41 of 54 hard cases got no alert, and after the first fix still 23 of 53.
- **Cause:** plans were found by their distance from a price, and numbers such as "50+ saved replies" were taken for marketing totals.
- **Fix:** everything from the first price to the FAQ counts as a plan (`packages/core/src/page-sections.ts`). In a new blind test of 55 changes none was missed.
- **Tests:** `packages/core/src/summarize-change.review.test.ts`.

## A recheck waited 60 minutes instead of 30 (25 Dec 2026, production)
- **Symptom:** a page was rechecked after an hour.
- **Cause:** due pages were taken in order of time. Eight other pages were due a few seconds earlier and took all eight places of the run.
- **Fix:** rechecks go first (`packages/db/src/lease.ts`).
- **Test:** `takes a recheck before pages that have waited longer`.

## A cleaner update looked like a price change (24 Dec 2026, review)
- **Symptom:** after a new cleaner version, unchanged pages would have been reported as changed.
- **Cause:** text cleaned by the new version was compared with text cleaned by the old one.
- **Fix:** the next check cleans the stored HTML of the baseline again, before it compares (`apps/worker/src/check.ts`).
- **Tests:** `is cleaned again, so an unchanged page isn't a change`, `still shows a real change`.

## Pages were blamed for our own crashes (24 Dec 2026, review)
- **Symptom:** three crashes of our own would have stopped the checks of a healthy page.
- **Cause:** a crash raised the same counter as a failure of the page.
- **Fix:** crashes don't count, and neither do timeouts when none of at least 3 pages answered (`apps/worker/src/tick.ts`).
- **Test:** `saves every kind of result, also when one check crashes`.

## One character stopped a page from being saved (24 Dec 2026, review)
- **Symptom:** a page with a NUL character or half an emoji crashed on every check.
- **Cause:** Postgres can't store these characters in text or JSON.
- **Fix:** the cleaner leaves them out (`packages/core/src/canonicalize.ts`).
- **Test:** `leaves out characters Postgres can't store`.

## The log showed the query, not the reason (24 Dec 2026, review)
- **Symptom:** `runs.error` held a long SQL query and nothing about why it failed.
- **Cause:** Drizzle puts the query in the message and the reason in `cause`.
- **Fix:** the cause comes first (`apps/worker/src/errors.ts`).
- **Test:** `records why a query failed, not only the query`.

## Some prices and limits were invisible (23–24 Dec 2026, review)
- **Symptom:** prices behind a monthly/yearly switch, raised cents, trials in a dropdown and features without text could change without being noticed.
- **Cause:** the cleaner read only visible text, dropped menus with everything in them, and treated some numbers as footnotes.
- **Fix:** prices in attributes are read, menus with text stay, and a heading without text is a part of the fingerprint (`packages/core/src/canonicalize.ts`, `attribute-prices.ts`, `blocks.ts`).
- **Tests:** `keeps both sides of a monthly/yearly switch, next to the plan's name`, `notices a shorter trial in a dropdown and a price above a star`, `notices when a feature without text moves to another plan`.

## Broken HTML took 7 seconds (23 Dec 2026, own test)
- **Symptom:** a page with thousands of open tags blocked the cleaner.
- **Cause:** every tag searched the whole list of open elements.
- **Fix:** at most 64 open elements are followed (`packages/core/src/canonicalize.ts`).
- **Test:** `handles thousands of unclosed elements in linear time`.

## An internal address passed the URL guard (22 Dec 2026, own test)
- **Symptom:** `http://0x7f.1../` was allowed and became `127.0.0.1`. Of 14,400 generated attack URLs, 1,302 passed.
- **Cause:** with an empty label the URL parser sees no IP address, but the network does.
- **Fix:** host names with an empty label are rejected (`packages/core/src/guard.ts`). Now 0 of 14,400 pass.
- **Test:** `http://0x7f.1../` in `packages/core/src/guard.test.ts`.

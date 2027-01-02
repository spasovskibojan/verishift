# ADR-003: Security

Status: Accepted (2 Jan 2027)

## Context
The Worker downloads pages from a reviewed list of sources and follows their redirects.
A bad source URL or a redirect could point the fetcher at an internal address (SSRF).
The text of those pages ends up in a database, in messages and on a public website, and it can contain anything.
A push to `main` goes live by itself, so the accounts that can push or deploy are part of the risk.

## Decision: fetching
`checkUrl()` in `packages/core/src/guard.ts` is the only place that decides whether a URL may be fetched.

- It checks the parsed hostname, never the raw string. The URL parser turns `2130706433`, `0x7f.1` and `127.1` into `127.0.0.1`.
- Allowed: `http` and `https` on their default port.
- Rejected: every IP literal (public ones too), userinfo, single-label hosts, `localhost`, `.localhost`, `.local`, `.internal` and `.arpa`.
- A trailing dot is removed before the hostname check, so `localhost.` is rejected as well.
- Hostnames with an empty label are rejected. The parser does not see an IP in `0x7f.1..`, but it becomes `127.0.0.1` once the dots are removed.

`fetchPage()` in `packages/core/src/fetch.ts` is the only code that downloads a source page.

- Redirects are followed by hand, at most 5, and every hop goes through `checkUrl()` before it is requested.
- A redirect must keep the last two hostname labels of the source. Otherwise the result is `redirected`, which counts as a failure: after three in a row the checks stop and a person decides.
- A redirect is not followed when the robots.txt of the new address forbids it. If that file can't be read within 3 s, the redirect is followed.
- One 10 s timeout covers all hops and the body.
- The 4 MB limit counts decompressed bytes while streaming, so a compression bomb is cut off early.
- Only `text/html` is read. Scripts are never executed.
- `robots.txt` goes through the same function with two exceptions: any content type is accepted, and a redirect may lead to another domain. The guard still checks every hop, and the file is only searched for rules, never stored.

## Decision: text from other sites
- It is never rendered as HTML. React escapes it, and a test fails when the website uses raw HTML.
- Telegram gets it as plain text, without a parse mode.
- Invisible and control characters are removed before both.
- The website is static files, so no server code runs for a visitor. The browser runs the scripts of Next.js, and the Content-Security-Policy allows no scripts from other sites.

## Decision: rights
- Each part has its own database role (`0004_add_roles.sql`). The website can only read four tables, not the full page texts. The Worker can't delete a row. A new table is closed until it is granted.
- Secrets are in Cloudflare and in gitignored files, never in the repository. A deploy without one of them fails.
- The deploy hook has no login: its address is the only protection, so it is a secret and is never logged. Whoever has it can start builds, but can't change what is built.
- GitHub Actions run with read access and pinned commits. A ruleset keeps `main` from being deleted or its history from being rewritten.

## Accepted risks
Read on 2 Jan 2027, in Cloudflare's [build settings](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) and in GitHub's public data about the app.

| Risk | Why it is accepted | What limits it |
|---|---|---|
| Cloudflare's GitHub app may write code, pull requests, deployments and repository settings. Building needs only to read the code and report the result | GitHub lets you accept the rights of an app or not use it, not choose single ones | It is installed for this repository only. The alternative is a deploy from GitHub Actions with a token of our own |
| The build token that Cloudflare creates may change every Worker, KV and R2 in the account, not only the website. A bad package in a build could reach the engine | The account has nothing but this project | The lockfile is frozen, versions are exact, and install scripts run only for approved packages. A token of our own with fewer rights is possible and comes before the first customer |
| `esbuild` 0.18.20 (GHSA-67mh-4wv8-2f99, medium): any website can read from its development server | It comes with `drizzle-kit`, which only translates TypeScript files with it. Its development server is never started, and it is not part of what is deployed | Ends with Drizzle 1.0: its release candidate no longer depends on it |

## Known limits
- DNS names that resolve to a private IP are not caught, because the guard never resolves DNS. This is acceptable for a fixed, reviewed source list. It has to be revisited before users can add their own URLs.
- Two labels are not always one owner: `a.co.uk` and `b.co.uk` count as the same domain. This can accept a foreign redirect, but it never blocks a valid page, and the guard still applies. A Public Suffix List library would fix it.

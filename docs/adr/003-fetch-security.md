# ADR-003: Fetch security

Status: Draft (22 Dec 2026)

## Context
The Worker downloads pages from a reviewed list of sources and follows their redirects.
A bad source URL or a redirect could point the fetcher at an internal address (SSRF).

## Decision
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

## Known limits
- DNS names that resolve to a private IP are not caught, because the guard never resolves DNS. This is acceptable for a fixed, reviewed source list. It has to be revisited before users can add their own URLs.
- Two labels are not always one owner: `a.co.uk` and `b.co.uk` count as the same domain. This can accept a foreign redirect, but it never blocks a valid page, and the guard still applies. A Public Suffix List library would fix it.

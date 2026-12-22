import { describe, expect, it } from "vitest";
import { checkUrl, type GuardReason } from "./guard.ts";

const REJECTED: [input: string, reason: GuardReason][] = [
  ["http://127.0.0.1/", "ip_literal"],
  ["http://2130706433/", "ip_literal"],
  ["http://0x7f.1/", "ip_literal"],
  ["http://0177.0.0.1/", "ip_literal"],
  ["http://127.1/", "ip_literal"],
  ["http://127.0.0.1./", "ip_literal"],
  ["http://%31%32%37.0.0.1/", "ip_literal"],
  ["http://１２７。０。０。１/", "ip_literal"],
  ["http://169.254.169.254/latest/meta-data/", "ip_literal"],
  ["http://10.0.0.5/", "ip_literal"],
  ["https://8.8.8.8/", "ip_literal"],
  ["http://[::1]/", "ip_literal"],
  ["http://[::ffff:127.0.0.1]/", "ip_literal"],
  ["http://user@127.0.0.1/", "userinfo"],
  ["https://user:pass@example.com/", "userinfo"],
  ["https://example.com@evil.com/", "userinfo"],
  ["http://localhost/", "internal_host"],
  ["http://LOCALHOST/", "internal_host"],
  ["http://localhost./", "internal_host"],
  ["http://app.localhost/", "internal_host"],
  ["http://printer.local/", "internal_host"],
  ["http://metadata.google.internal/", "internal_host"],
  ["http://metadata.google.internal./", "internal_host"],
  ["http://1.0.0.127.in-addr.arpa/", "internal_host"],
  ["http://intranet/", "single_label"],
  ["http://intranet./", "single_label"],
  ["https://example.com:8080/", "port"],
  ["http://example.com:443/", "port"],
  ["https://example.com:80/", "port"],
  ["file:///etc/passwd", "scheme"],
  ["javascript:alert(1)", "scheme"],
  ["data:text/html,hi", "scheme"],
  ["ftp://example.com/", "scheme"],
  ["", "invalid_url"],
  ["/pricing", "invalid_url"],
  ["https://", "invalid_url"],
  ["http://foo.123/", "invalid_url"],
  ["http://0x7f.1../", "invalid_url"],
  ["http://0xa9fea9fe../", "invalid_url"],
  ["http://foo.123../", "invalid_url"],
  ["http://localhost../", "invalid_url"],
  ["https://a..example.com/", "invalid_url"],
  ["https://.example.com/", "invalid_url"],
  ["http://./", "invalid_url"],
];

const ALLOWED: [input: string, href: string][] = [
  ["https://claude.com/pricing", "https://claude.com/pricing"],
  ["http://example.com/", "http://example.com/"],
  ["https://example.com:443/pricing", "https://example.com/pricing"],
  ["http://example.com:80/", "http://example.com/"],
  ["https://example.com./pricing?plan=pro", "https://example.com/pricing?plan=pro"],
  ["https://münchen.de/preise", "https://xn--mnchen-3ya.de/preise"],
  ["https://pricing.small-startup.co.uk/", "https://pricing.small-startup.co.uk/"],
  ["https://localhost.example.com/", "https://localhost.example.com/"],
  ["https://internal.dev/", "https://internal.dev/"],
];

describe("checkUrl", () => {
  it.each(REJECTED)("rejects %s as %s", (input, reason) => {
    expect(checkUrl(input)).toEqual({ ok: false, reason });
  });

  it.each(ALLOWED)("allows %s", (input, href) => {
    const result = checkUrl(input);
    expect(result.ok && result.url.href).toBe(href);
  });
});

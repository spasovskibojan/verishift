export type GuardReason =
  | "invalid_url"
  | "scheme"
  | "port"
  | "userinfo"
  | "ip_literal"
  | "single_label"
  | "internal_host";

export type GuardResult = { ok: true; url: URL } | { ok: false; reason: GuardReason };

const ALLOWED_PROTOCOLS = new Set(["http:", "https:"]);
const INTERNAL_TLDS = new Set(["localhost", "local", "internal", "arpa"]);
const IPV4 = /^\d+\.\d+\.\d+\.\d+$/;

// Works on the parsed hostname: the URL parser turns 2130706433 and 0x7f.1 into 127.0.0.1.
export function checkUrl(input: string): GuardResult {
  if (!URL.canParse(input)) return reject("invalid_url");
  const url = new URL(input);

  if (!ALLOWED_PROTOCOLS.has(url.protocol)) return reject("scheme");
  if (url.port !== "") return reject("port");
  if (url.username !== "" || url.password !== "") return reject("userinfo");

  // Only one trailing dot is valid. The parser misses the IP in 0x7f.1.. until the dots are gone.
  const hostname = url.hostname.replace(/\.$/, "");
  if (hostname.split(".").includes("")) return reject("invalid_url");

  const reason = checkHostname(hostname);
  if (reason) return reject(reason);

  url.hostname = hostname;
  return { ok: true, url };
}

function checkHostname(hostname: string): GuardReason | null {
  if (hostname.startsWith("[") || IPV4.test(hostname)) return "ip_literal";

  const labels = hostname.split(".");
  const tld = labels.at(-1) ?? "";
  if (INTERNAL_TLDS.has(tld)) return "internal_host";
  if (labels.length < 2) return "single_label";
  return null;
}

function reject(reason: GuardReason): GuardResult {
  return { ok: false, reason };
}

// Identifies a page, so the same page can't be added twice. Only for comparing, never for fetching.
export function normalizeUrl(url: URL): string {
  const hostname = url.hostname.replace(/^www\./, "");
  const path = url.pathname.replace(/\/+$/, "");

  const query = new URLSearchParams(url.search);
  for (const name of [...query.keys()]) {
    if (name.startsWith("utm_")) query.delete(name);
  }
  query.sort();

  return `https://${hostname}${path}${query.size > 0 ? `?${query}` : ""}`;
}

export interface RawPage {
  sourceId: number;
  fetchedAt: Date;
  html: string;
}

// Stored without gzip: 1 GB holds about 1,400 full pages, and only new versions are written.
export async function putRaw(kv: KVNamespace, { sourceId, fetchedAt, html }: RawPage): Promise<string> {
  const key = `raw/${sourceId}/${fetchedAt.toISOString()}.html`;
  await kv.put(key, html);
  return key;
}

export function getRaw(kv: KVNamespace, key: string): Promise<string | null> {
  return kv.get(key);
}

// The versions are already saved, so a page that can't be deleted only takes up space.
export async function deleteRaw(kv: KVNamespace, keys: string[]): Promise<void> {
  const results = await Promise.allSettled(keys.map((key) => kv.delete(key)));
  results.forEach((result, index) => {
    if (result.status === "rejected") console.warn(`Raw page not deleted: ${keys[index]}: ${result.reason}`);
  });
}

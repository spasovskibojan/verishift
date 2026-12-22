export interface RawPage {
  sourceId: number;
  fetchedAt: Date;
  html: string;
}

// Stored without gzip: compressing takes 1-41 ms of CPU per page and a free tick has 10 ms.
export async function putRaw(kv: KVNamespace, { sourceId, fetchedAt, html }: RawPage): Promise<string> {
  const key = `raw/${sourceId}/${fetchedAt.toISOString()}.html`;
  await kv.put(key, html);
  return key;
}

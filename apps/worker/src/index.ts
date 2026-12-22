import { fetchPage } from "@verishift/core";
import { putRaw } from "./raw.ts";

interface Env {
  RAW: KVNamespace;
}

// Temporary: stores one sample page to prove fetch and storage. W1-D4-T2 replaces it with the real tick.
const SAMPLE = { sourceId: 0, url: "https://replicate.com/pricing" };

export default {
  async scheduled(_controller, env) {
    const page = await fetchPage(SAMPLE.url, { fetch });
    if (page.status !== "ok") throw new Error(`Sample page not stored: ${JSON.stringify(page)}`);

    const key = await putRaw(env.RAW, { sourceId: SAMPLE.sourceId, fetchedAt: new Date(), html: page.html });
    console.log(`Stored ${key} (${page.html.length} chars)`);
  },
} satisfies ExportedHandler<Env>;

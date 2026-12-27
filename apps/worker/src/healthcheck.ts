import type { FetchFn } from "@verishift/core";

const TIMEOUT_MS = 10_000;

// Tells Healthchecks.io that everything works. It writes an email when these calls stop. The URL is a secret, so it
// is never logged, and a failed call must not fail the run.
export async function pingHealthcheck(url: string, fetch: FetchFn): Promise<void> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    // A wrong URL also answers with 200, but with another text.
    if ((await response.text()).trim() !== "OK") console.warn("Healthchecks.io doesn't know the check");
  } catch {
    console.warn("Healthchecks.io didn't answer");
  }
}

import { DurableObject } from "cloudflare:workers";
import { type ClaimedSource, connect } from "@verishift/db";
import { type CheckResult, checkSource } from "./check.ts";
import { runTick } from "./tick.ts";

interface Env {
  DATABASE_URL: string;
  RAW: KVNamespace;
  CHECKER: DurableObjectNamespace<Checker>;
  TICKER: DurableObjectNamespace<Ticker>;
}

const CHECK_CRON = "*/30 * * * *";
// The Neon databases are in Frankfurt.
const LOCATION = { locationHint: "weur" } as const;

// Runs one page check. A normal Worker call is stopped at 10 ms of CPU on the free plan, and a page needs up to 90.
export class Checker extends DurableObject<Env> {
  async check(source: ClaimedSource): Promise<CheckResult> {
    // Links the CPU time in Workers Logs to a page.
    console.log(JSON.stringify({ source: source.id, location: await currentLocation() }));
    return checkSource(source, { db: connect(this.env.DATABASE_URL), raw: this.env.RAW, fetch });
  }
}

// Runs one tick. In the cron itself a tick took 9-20 ms of CPU, and Cloudflare may stop it at 10 ms.
export class Ticker extends DurableObject<Env> {
  tick(): Promise<void> {
    const { CHECKER, DATABASE_URL } = this.env;
    return runTick(connect(DATABASE_URL), async (source) =>
      CHECKER.get(CHECKER.idFromName(String(source.id)), LOCATION).check(source),
    );
  }
}

// Temporary, until the location of the checks is written down in ADR-001.
async function currentLocation(): Promise<string | null> {
  try {
    const response = await fetch("https://www.cloudflare.com/cdn-cgi/trace", { signal: AbortSignal.timeout(2_000) });
    const trace = await response.text();
    return ["colo", "loc"].map((key) => new RegExp(`^${key}=(.*)$`, "m").exec(trace)?.[1]).join(" ");
  } catch {
    return null;
  }
}

export default {
  async scheduled({ cron }, env) {
    if (cron !== CHECK_CRON) throw new Error(`Unknown cron: ${cron}`);

    await env.TICKER.get(env.TICKER.idFromName("tick"), LOCATION).tick();
  },
} satisfies ExportedHandler<Env>;

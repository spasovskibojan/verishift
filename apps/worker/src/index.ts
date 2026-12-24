import { DurableObject } from "cloudflare:workers";
import { type ClaimedSource, connect } from "@verishift/db";
import { type CheckResult, checkSource } from "./check.ts";
import { runTick } from "./tick.ts";

interface Env {
  DATABASE_URL: string;
  RAW: KVNamespace;
  CHECKER: DurableObjectNamespace<Checker>;
}

const CHECK_CRON = "*/30 * * * *";

// Runs one page check. A normal Worker call is stopped at 10 ms of CPU on the free plan, and a page needs up to 90.
export class Checker extends DurableObject<Env> {
  check(source: ClaimedSource): Promise<CheckResult> {
    return checkSource(source, { db: connect(this.env.DATABASE_URL), raw: this.env.RAW, fetch });
  }
}

export default {
  async scheduled({ cron }, env) {
    if (cron !== CHECK_CRON) throw new Error(`Unknown cron: ${cron}`);

    await runTick(connect(env.DATABASE_URL), async (source) => {
      const id = env.CHECKER.idFromName(String(source.id));
      return env.CHECKER.get(id, { locationHint: "weur" }).check(source);
    });
  },
} satisfies ExportedHandler<Env>;

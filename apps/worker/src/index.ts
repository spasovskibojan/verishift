import { DurableObject } from "cloudflare:workers";
import { type ClaimedSource, connect } from "@verishift/db";
import { type CheckResult, checkSource } from "./check.ts";
import { report } from "./report.ts";
import { runTick } from "./tick.ts";

interface Env {
  DATABASE_URL: string;
  RAW: KVNamespace;
  CHECKER: DurableObjectNamespace<Checker>;
  TICKER: DurableObjectNamespace<Ticker>;
  // Missing in local runs, which then send nothing.
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  HEALTHCHECK_URL?: string;
}

const CHECK_CRON = "*/30 * * * *";
// The Neon databases are in Frankfurt.
const LOCATION = { locationHint: "weur" } as const;

// Runs one page check. A normal Worker call is stopped at 10 ms of CPU on the free plan, and a page needs up to 90.
export class Checker extends DurableObject<Env> {
  check(source: ClaimedSource): Promise<CheckResult> {
    // Links the CPU time in Workers Logs to a page.
    console.log(JSON.stringify({ source: source.id }));
    return checkSource(source, { db: connect(this.env.DATABASE_URL), raw: this.env.RAW, fetch });
  }
}

// Runs one tick. In the cron itself a tick took 9-20 ms of CPU, and Cloudflare may stop it at 10 ms.
export class Ticker extends DurableObject<Env> {
  async tick(): Promise<void> {
    const { CHECKER, DATABASE_URL, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, HEALTHCHECK_URL } = this.env;
    const db = connect(DATABASE_URL);
    let isGood = false;
    try {
      const result = await runTick(db, async (source) =>
        CHECKER.get(CHECKER.idFromName(String(source.id)), LOCATION).check(source),
      );
      isGood = result === "succeeded";
    } finally {
      const config = { telegramToken: TELEGRAM_BOT_TOKEN, telegramChatId: TELEGRAM_CHAT_ID, healthcheckUrl: HEALTHCHECK_URL };
      await report(db, { ...config, fetch }, isGood);
    }
  }
}

export default {
  async scheduled({ cron }, env) {
    if (cron !== CHECK_CRON) throw new Error(`Unknown cron: ${cron}`);

    await env.TICKER.get(env.TICKER.idFromName("tick"), LOCATION).tick();
  },
} satisfies ExportedHandler<Env>;

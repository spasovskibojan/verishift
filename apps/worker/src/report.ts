import type { FetchFn } from "@verishift/core";
import { findDueDigest, hasStuckAlerts, type HttpDatabase, readWeek, saveDigest } from "@verishift/db";
import { deliverAlerts } from "./deliver.ts";
import { messageOf } from "./errors.ts";
import { pingHealthcheck } from "./healthcheck.ts";
import { buildDigest } from "./messages.ts";

export interface ReportConfig {
  telegramToken?: string;
  telegramChatId?: string;
  healthcheckUrl?: string;
  fetch: FetchFn;
}

// The last step of every run: writes the weekly digest, sends the pending alerts and tells Healthchecks.io that all
// is well. A problem here never fails the run. It only stops the ping, and then Healthchecks.io writes an email.
// Its answer: whether there is a new change for the website.
export async function report(db: HttpDatabase, config: ReportConfig, isRunGood: boolean): Promise<boolean> {
  const { telegramToken: token, telegramChatId: chatId, healthcheckUrl, fetch } = config;
  let isSiteOutdated = false;
  const isDigestDone = await isDone("The digest", () => createDueDigest(db));
  const isDelivered = await isDone("The delivery", async () => {
    const onNewChange = () => {
      isSiteOutdated = true;
    };
    if (token && chatId) await deliverAlerts(db, { token, chatId, fetch }, onNewChange);
    // A local run has none of the three. In production an empty one must not go unnoticed.
    else if (healthcheckUrl) throw new Error("a Telegram secret is missing");
    if (await hasStuckAlerts(db)) throw new Error("some alerts can't be sent");
  });
  if (healthcheckUrl && isRunGood && isDigestDone && isDelivered) await pingHealthcheck(healthcheckUrl, fetch);
  return isSiteOutdated;
}

async function createDueDigest(db: HttpDatabase): Promise<void> {
  const week = await findDueDigest(db);
  if (week) await saveDigest(db, week, buildDigest(week, await readWeek(db, week)));
}

async function isDone(name: string, step: () => Promise<void>): Promise<boolean> {
  try {
    await step();
    return true;
  } catch (error) {
    console.error(`${name} failed: ${messageOf(error)}`);
    return false;
  }
}

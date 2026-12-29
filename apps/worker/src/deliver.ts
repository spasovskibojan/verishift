import type { ChangeSummary } from "@verishift/core";
import {
  type HttpDatabase,
  type Judgment,
  markAlertSent,
  type PendingAlert,
  reserveAlerts,
  saveAlertError,
  saveJudgments,
} from "@verishift/db";
import { messageOf } from "./errors.ts";
import { buildFallback, buildMessage, isNight, summaryOf } from "./messages.ts";
import { type SendResult, sendMessage, type TelegramConfig } from "./telegram.ts";

// Stops well before the reservation of 5 minutes ends, so two runs never send the same alert.
const SEND_BUDGET_MS = 3 * 60_000;
// Telegram allows about one message a second in a chat.
const PAUSE_MS = 1_000;

interface JudgedAlert {
  alert: PendingAlert;
  // Null when the alert isn't about a change, or when its texts can't be compared.
  summary: ChangeSummary | null;
}

// Sends the pending alerts. What can't be sent stays pending for the next run. Calls `onNewChange` before it sends
// anything, so an error of Telegram doesn't hide a change from the website.
export async function deliverAlerts(db: HttpDatabase, telegram: TelegramConfig, onNewChange: () => void): Promise<void> {
  const deadline = Date.now() + SEND_BUDGET_MS;
  const judged = (await reserveAlerts(db)).map(judge);
  await saveJudgments(db, judged.flatMap(judgmentOf));
  if (judged.some(isNewForWebsite)) onNewChange();

  const toSend = judged.filter(({ summary }) => summary?.isImportant !== false);
  for (const [index, { alert, summary }] of toSend.entries()) {
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    if (Date.now() > deadline) return;

    const result = await send(telegram, alert, summary);
    if (result.status === "sent") {
      // Tried twice, because without it the next run sends the same message again.
      await markAlertSent(db, alert.id).catch(() => markAlertSent(db, alert.id));
      continue;
    }
    console.error(`Alert ${alert.id} was not sent: ${result.error}`);
    await saveAlertError(db, alert.id, result.error);
    // The next message would fail too.
    if (result.status !== "unclear") return;
  }
}

// A page that can't be compared is sent without details. It must not block the others or get lost.
function judge(alert: PendingAlert): JudgedAlert {
  try {
    return { alert, summary: summaryOf(alert) };
  } catch (error) {
    console.error(`Change ${alert.change?.id} could not be compared: ${messageOf(error)}`);
    return { alert, summary: null };
  }
}

// An alert that couldn't be sent is judged again in every run, but the website needs its change only once.
function isNewForWebsite({ alert: { change, source }, summary }: JudgedAlert): boolean {
  return summary?.isImportant === true && change?.isJudged === false && source?.isCanary === false;
}

function judgmentOf({ alert, summary }: JudgedAlert): Judgment[] {
  if (!alert.change || !summary) return [];
  const { isImportant, sections, reordered, claims } = summary;
  return [{ alertId: alert.id, changeId: alert.change.id, isImportant, details: { sections, reordered, claims } }];
}

async function send(telegram: TelegramConfig, alert: PendingAlert, summary: ChangeSummary | null): Promise<SendResult> {
  const isSilent = isNight(new Date());
  const result = await sendMessage(telegram, buildMessage(alert, summary), isSilent);
  return result.status === "rejected" ? sendMessage(telegram, buildFallback(alert), isSilent) : result;
}

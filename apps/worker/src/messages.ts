import { type ChangedSection, type ChangeSummary, hasPrice, summarizeChange } from "@verishift/core";
import type { ChangedPage, PendingAlert, WeekSummary } from "@verishift/db";
import type { TelegramMessage } from "./telegram.ts";

// Telegram's own limit is 4,096.
const MAX_MESSAGE_LENGTH = 4_000;
const MAX_LINE_LENGTH = 160;
const MAX_CHANGED_LINES = 12;
// How much of an equal beginning stays in front of the first difference.
const SHOWN_BEFORE_DIFFERENCE = 40;
const MAX_LISTED = 15;
const ELLIPSIS = "…";

const TIME = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Skopje",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const HOUR = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Skopje", hour: "numeric", hourCycle: "h23" });
const NIGHT_START = 22;
const NIGHT_END = 8;

export function isNight(now: Date): boolean {
  const hour = Number(HOUR.format(now));
  return hour >= NIGHT_START || hour < NIGHT_END;
}

// Null for a change that doesn't matter.
export function summaryOf({ change }: PendingAlert): ChangeSummary | null {
  return change && summarizeChange(change.before, change.after);
}

export function buildMessage(alert: PendingAlert, summary: ChangeSummary | null): TelegramMessage {
  const { kind, detail, createdAt } = alert;
  const name = nameOf(alert);
  const button = buttonOf(alert);

  switch (kind) {
    case "change":
      return withQuote(
        `${name} changed its pricing page`,
        summary ? describeChange(summary) : "The change could not be read.",
        `Change ${alert.change?.id} · confirmed ${TIME.format(createdAt)}`,
        button,
      );
    case "source_dead":
      return withQuote(`${name}: checks stopped`, detail ?? "unknown", "The page is not checked again until you bring it back.", button);
    case "no_prices":
      return {
        text: `${name}: no prices on the page, twice in a row\n\nThis can be a real change, such as "Contact sales". If the next check fails too, the checks stop.`,
        button,
      };
    case "source_unstable":
      return { text: `${name}: the page is different on every check\n\nThe next check is in 7 days.`, button };
    case "run_failed":
      return { text: `A run failed: ${detail}\n\nThe reason is in the table "runs". There is at most one such message a day.` };
    case "digest":
      return { text: shorten(detail ?? "", MAX_MESSAGE_LENGTH) };
  }
}

// Sent when Telegram doesn't accept the full message, so the event isn't lost.
export function buildFallback(alert: PendingAlert): TelegramMessage {
  return { text: `${nameOf(alert)}: alert ${alert.id} (${alert.kind}) could not be shown. Look at it in the database.` };
}

function nameOf({ source }: PendingAlert): string {
  if (!source) return "Verishift";
  const company = shorten(source.company, MAX_LINE_LENGTH);
  return source.isCanary ? `[TEST] ${company}` : company;
}

function buttonOf({ source }: PendingAlert): TelegramMessage["button"] {
  return source ? { label: "Open the page", url: source.url } : undefined;
}

function withQuote(title: string, quoted: string, footer: string, button: TelegramMessage["button"]): TelegramMessage {
  const room = MAX_MESSAGE_LENGTH - title.length - footer.length - 4;
  const quote = shorten(withoutControlCharacters(quoted), room).trim() || "(empty)";
  return {
    text: `${title}\n\n${quote}\n\n${footer}`,
    quote: { offset: title.length + 2, length: quote.length },
    button,
  };
}

// Text of other sites can hide or reverse what follows it with invisible characters.
function withoutControlCharacters(text: string): string {
  return text.replace(/[^\P{C}\n]/gu, "");
}

function describeChange({ sections, reordered }: ChangeSummary): string {
  const parts: string[] = [];
  let room = MAX_CHANGED_LINES;
  let hidden = 0;
  for (const section of pricesFirst(sections)) {
    const lines = changedLines(section);
    const shown = lines.slice(0, room);
    room -= shown.length;
    hidden += lines.length - shown.length;
    if (shown.length > 0) parts.push([shorten(section.heading, MAX_LINE_LENGTH), ...shown].filter(Boolean).join("\n"));
  }
  if (hidden > 0) parts.push(`${ELLIPSIS} and ${hidden} more lines`);
  if (reordered.length > 0) parts.push(`Same text in a new order or place: ${listOf(reordered.map((heading) => shorten(heading || "a price list", MAX_LINE_LENGTH)))}`);
  return parts.join("\n\n");
}

function pricesFirst(sections: ChangedSection[]): ChangedSection[] {
  const hasPriceChange = ({ removed, added }: ChangedSection) => [...removed, ...added].some(hasPrice);
  return [...sections.filter(hasPriceChange), ...sections.filter((section) => !hasPriceChange(section))];
}

function changedLines({ removed, added }: ChangedSection): string[] {
  const linesOf = (sign: string, lines: string[], others: string[]) =>
    lines.map((line, index) => `${sign} ${shorten(fromDifference(line, others[index] ?? ""), MAX_LINE_LENGTH)}`);
  return [...linesOf("-", removed, added), ...linesOf("+", added, removed)];
}

// In a long line the difference can be far behind the visible part.
function fromDifference(line: string, other: string): string {
  if (line.length <= MAX_LINE_LENGTH) return line;
  let start = 0;
  while (start < line.length && line[start] === other[start]) start++;
  const cut = Math.min(start - SHOWN_BEFORE_DIFFERENCE, line.length - MAX_LINE_LENGTH + ELLIPSIS.length);
  return cut > 0 ? ELLIPSIS + line.slice(cut).replace(/^[\uDC00-\uDFFF]/, "") : line;
}

function shorten(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  // Never half an emoji: Telegram doesn't accept it.
  return text.slice(0, maxLength - ELLIPSIS.length).replace(/[\uD800-\uDBFF]$/, "") + ELLIPSIS;
}

function listOf(items: string[]): string {
  const rest = items.length - MAX_LISTED;
  return items.slice(0, MAX_LISTED).join(", ") + (rest > 0 ? ` and ${rest} more` : "");
}

export function buildDigest(week: WeekSummary): string {
  const pagesOf = (pages: ChangedPage[]) => listOf(pages.map(({ id, company }) => `${company} (${id})`));
  const { important, unimportant, problems, silent } = week;
  const lines = [
    "Your week",
    "",
    `Page checks: ${week.checks}, failed: ${week.failedChecks}`,
    `Failed runs: ${week.failedRuns}`,
    `Changes that went away again: ${week.noise}`,
    "",
    `Important changes: ${important.length}`,
    ...(important.length > 0 ? [pagesOf(important)] : []),
    `Other changes, without an alert: ${unimportant.length}`,
    ...(unimportant.length > 0 ? [pagesOf(unimportant)] : []),
  ];
  if (problems.length > 0) lines.push("", `Pages with a problem: ${listOf(problems.map(({ company, status }) => `${company} (${status})`))}`);
  if (silent.length > 0) lines.push("", `No good answer for two days: ${listOf(silent)}`);
  if (problems.length + silent.length === 0) lines.push("", "All pages work.");
  return lines.join("\n");
}

import type { Block } from "@verishift/core";
import type { HttpDatabase, PendingAlert } from "@verishift/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { report } from "./report.ts";

const store = vi.hoisted(() => ({
  findDueDigest: vi.fn(),
  readWeek: vi.fn(),
  saveDigest: vi.fn(),
  reserveAlerts: vi.fn(),
  saveJudgments: vi.fn(),
  markAlertSent: vi.fn(),
  saveAlertError: vi.fn(),
  hasStuckAlerts: vi.fn(),
}));
vi.mock("@verishift/db", () => store);

const db = {} as HttpDatabase;
const TOKEN = "123:secret-token";
const PING = "https://hc-ping.example/secret-id";
const telegram = vi.fn<(body: { text: string }) => Response>();
const ping = vi.fn();
const fetch = async (url: string, init: RequestInit) => {
  if (url !== PING) return telegram(JSON.parse(init.body as string));
  ping();
  return new Response("OK");
};
const config = { telegramToken: TOKEN, telegramChatId: "42", healthcheckUrl: PING, fetch };

const price = (amount: string): Block[] => [{ heading: "Pro", text: amount }];
const alert = (id: number, before = "$20", after = "$25"): PendingAlert => ({
  id,
  kind: "change",
  detail: null,
  createdAt: new Date(),
  source: { company: `Company ${id}`, url: "https://acme.com/", isCanary: false },
  change: { id: id * 10, isJudged: false, before: price(before), after: price(after) },
});
const priceChange = { sections: [{ heading: "Pro", removed: ["$20"], added: ["$25"] }], reordered: [], claims: [] };
const ok = () => new Response("{}");
const status = (code: number) => new Response("{}", { status: code });

const run = async (isRunGood = true) => {
  const done = report(db, config, isRunGood);
  await vi.runAllTimersAsync();
  return done;
};
const sentIds = () => store.markAlertSent.mock.calls.map(([, id]) => id);
const errors = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ now: new Date("2026-12-27T12:00:00Z") });
  vi.spyOn(console, "error").mockImplementation(errors);
  store.findDueDigest.mockResolvedValue(null);
  store.reserveAlerts.mockResolvedValue([]);
  store.hasStuckAlerts.mockResolvedValue(false);
  store.markAlertSent.mockResolvedValue(undefined);
  telegram.mockImplementation(ok);
});
afterEach(() => {
  expect(JSON.stringify([errors.mock.calls, store.saveAlertError.mock.calls])).not.toContain("secret");
  vi.useRealTimers();
});

describe("report: sending", () => {
  it("sends every important change once and saves the judgment of all", async () => {
    store.reserveAlerts.mockResolvedValue([alert(1), alert(2, "$20\nGet started", "$20"), alert(3)]);
    await run();

    expect(store.saveJudgments).toHaveBeenCalledExactlyOnceWith(db, [
      { alertId: 1, changeId: 10, isImportant: true, details: priceChange },
      { alertId: 2, changeId: 20, isImportant: false, details: { sections: [], reordered: [], claims: [] } },
      { alertId: 3, changeId: 30, isImportant: true, details: priceChange },
    ]);
    expect(telegram.mock.calls.map(([{ text }]) => text.split("\n")[0])).toEqual([
      "Company 1 changed its pricing page",
      "Company 3 changed its pricing page",
    ]);
    expect(sentIds()).toEqual([1, 3]);
    expect(ping).toHaveBeenCalledTimes(1);
  });

  it("saves the judgments before it sends anything", async () => {
    store.reserveAlerts.mockResolvedValue([alert(1)]);
    store.saveJudgments.mockRejectedValue(new Error("Neon is down"));
    await run();
    expect(telegram).not.toHaveBeenCalled();
    expect(ping).not.toHaveBeenCalled();
  });

  it("sends a change that can't be compared, without details", async () => {
    const broken = { ...alert(1), change: { id: 10, isJudged: false, before: null as unknown as Block[], after: [] } };
    store.reserveAlerts.mockResolvedValue([broken, alert(2)]);
    await run();
    expect(sentIds()).toEqual([1, 2]);
    expect(telegram.mock.calls[0]![0].text).toContain("The change could not be read.");
    expect(store.saveJudgments.mock.calls[0]![1]).toMatchObject([{ alertId: 2 }]);
  });

  it("is silent at night", async () => {
    vi.setSystemTime(new Date("2026-12-27T01:00:00Z"));
    store.reserveAlerts.mockResolvedValue([alert(1)]);
    await run();
    expect(telegram.mock.calls[0]![0]).toMatchObject({ disable_notification: true });
  });
});

describe("report: when Telegram doesn't accept a message", () => {
  beforeEach(() => store.reserveAlerts.mockResolvedValue([alert(1), alert(2)]));

  it("sends a short text instead of a rejected message", async () => {
    telegram.mockImplementationOnce(() => status(400));
    await run();
    expect(telegram.mock.calls[1]![0].text).toMatch(/^Company 1: alert 1 \(change\) could not be shown/);
    expect(sentIds()).toEqual([1, 2]);
  });

  it.each([400, 401, 403, 429])("stops on %i and keeps everything for the next run", async (code) => {
    telegram.mockImplementation(() => status(code));
    await run();
    expect(sentIds()).toEqual([]);
    expect(store.saveAlertError).toHaveBeenCalledExactlyOnceWith(db, 1, `http_${code}`);
    expect(telegram.mock.calls.length).toBe(code === 400 ? 2 : 1);
  });

  it("goes on with the next alert after a server error", async () => {
    telegram.mockImplementationOnce(() => status(502));
    await run();
    expect(store.saveAlertError).toHaveBeenCalledExactlyOnceWith(db, 1, "http_502");
    expect(sentIds()).toEqual([2]);
  });

  it("keeps the alert and hides the error when the request fails", async () => {
    telegram.mockImplementation(() => {
      throw new Error(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    });
    await run();
    expect(store.saveAlertError.mock.calls.map(([, id, error]) => [id, error])).toEqual([[1, "no_answer"], [2, "no_answer"]]);
  });

  it("tries again to mark a sent alert, so it isn't sent twice", async () => {
    store.markAlertSent.mockRejectedValueOnce(new Error("connection lost"));
    await run();
    expect(sentIds()).toEqual([1, 1, 2]);
    expect(telegram).toHaveBeenCalledTimes(2);
  });

  it("stops the ping when a sent alert can't be marked, because it will be sent again", async () => {
    store.markAlertSent.mockRejectedValue(new Error("Neon is down"));
    await run();
    expect(ping).not.toHaveBeenCalled();
  });

  it("sends the short text silently at night too", async () => {
    vi.setSystemTime(new Date("2026-12-27T01:00:00Z"));
    telegram.mockImplementationOnce(() => status(400));
    await run();
    expect(telegram.mock.calls[1]![0]).toMatchObject({ disable_notification: true });
  });

  it("stops sending long before its reservation ends", async () => {
    store.reserveAlerts.mockResolvedValue([alert(1), alert(2)]);
    telegram.mockImplementation(() => {
      vi.setSystemTime(Date.now() + 3 * 60_000);
      return ok();
    });
    await run();
    expect(sentIds()).toEqual([1]);
  });
});

describe("report: the digest", () => {
  const week = { key: "digest:2026-12-28", start: "a", end: "b", days: "21 Dec – 28 Dec" };

  it("is written before the alerts are sent, so it goes out in the same run", async () => {
    store.findDueDigest.mockResolvedValue(week);
    store.readWeek.mockResolvedValue({ checks: 5, failedChecks: 0, failedRuns: 0, noise: 0, important: [], unimportant: [], problems: [], silent: [] });
    await run();
    expect(store.saveDigest).toHaveBeenCalledExactlyOnceWith(db, week, expect.stringContaining("Page checks: 5"));
    expect(store.saveDigest.mock.invocationCallOrder[0]!).toBeLessThan(store.reserveAlerts.mock.invocationCallOrder[0]!);
  });

  it("doesn't stop the alerts when it fails", async () => {
    store.findDueDigest.mockRejectedValue(new Error("bad query"));
    store.reserveAlerts.mockResolvedValue([alert(1)]);
    await run();
    expect(sentIds()).toEqual([1]);
    expect(ping).not.toHaveBeenCalled();
  });
});

describe("report: the website", () => {
  const isOutdatedAfter = async (...alerts: PendingAlert[]) => {
    store.reserveAlerts.mockResolvedValue(alerts);
    return run();
  };
  const judged = { ...alert(1), change: { ...alert(1).change!, isJudged: true } };
  const testPage = { ...alert(1), source: { ...alert(1).source!, isCanary: true } };

  it("is outdated after a new important change", async () => {
    expect(await isOutdatedAfter(alert(1, "$20\nGet started", "$20"), alert(2))).toBe(true);
  });

  it.each([
    ["without a change", []],
    ["after an unimportant change", [alert(1, "$20\nGet started", "$20")]],
    ["after a change that waits for Telegram since an earlier run", [judged]],
    ["after a change of our test page", [testPage]],
  ])("is not outdated %s", async (_name, alerts) => {
    expect(await isOutdatedAfter(...alerts)).toBe(false);
  });

  it("is outdated also when Telegram and the database fail afterwards", async () => {
    telegram.mockImplementation(() => status(502));
    store.saveAlertError.mockRejectedValue(new Error("Neon is down"));
    expect(await isOutdatedAfter(alert(1))).toBe(true);
  });
});

describe("report: Healthchecks.io", () => {
  it.each([
    ["the run failed", () => {}, false],
    ["alerts are stuck", () => store.hasStuckAlerts.mockResolvedValue(true), true],
    ["the alerts can't be read", () => store.reserveAlerts.mockRejectedValue(new Error("Neon is down")), true],
  ])("hears nothing when %s", async (_name, arrange, isRunGood) => {
    arrange();
    await run(isRunGood);
    expect(ping).not.toHaveBeenCalled();
  });

  it.each(["telegramToken", "telegramChatId"] as const)("hears nothing when %s is empty, so it doesn't go unnoticed", async (secret) => {
    await report(db, { ...config, [secret]: "" }, true);
    expect(ping).not.toHaveBeenCalled();
    expect(errors).toHaveBeenCalledExactlyOnceWith("The delivery failed: a Telegram secret is missing");
    errors.mockClear();
  });

  it("logs why a query failed, not only the query", async () => {
    store.reserveAlerts.mockRejectedValue(new Error("Failed query: SELECT 1", { cause: new Error("connection refused") }));
    await run();
    expect(errors).toHaveBeenCalledExactlyOnceWith("The delivery failed: connection refused: Failed query: SELECT 1");
  });

  it("still sends the alerts after a failed run", async () => {
    store.reserveAlerts.mockResolvedValue([alert(1)]);
    await run(false);
    expect(sentIds()).toEqual([1]);
  });
});

it("sends nothing in a local run without secrets", async () => {
  await report(db, { fetch }, true);
  expect(store.reserveAlerts).not.toHaveBeenCalled();
  expect(telegram).not.toHaveBeenCalled();
  expect(ping).not.toHaveBeenCalled();
});

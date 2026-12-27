import { describe, expect, it, vi } from "vitest";
import { pingHealthcheck } from "./healthcheck.ts";
import { sendMessage } from "./telegram.ts";

const TOKEN = "123:secret-token";
const answer = (status: number) => vi.fn(async (_url: string, _init: RequestInit) => new Response("{}", { status }));
const send = (fetch: Parameters<typeof sendMessage>[0]["fetch"]) => sendMessage({ token: TOKEN, chatId: "42", fetch }, { text: "Hi" }, true);

describe("sendMessage", () => {
  it("sends plain text, the quote as code and the link as a button", async () => {
    const fetch = answer(200);
    const message = { text: "Acme\n\n- $1\n\nend", quote: { offset: 6, length: 4 }, button: { label: "Open", url: "https://acme.com/" } };
    expect(await sendMessage({ token: TOKEN, chatId: "42", fetch }, message, false)).toEqual({ status: "sent" });

    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    expect(init).toMatchObject({ method: "POST", redirect: "manual" });
    expect(JSON.parse(init.body as string)).toEqual({
      chat_id: "42",
      text: message.text,
      disable_notification: false,
      link_preview_options: { is_disabled: true },
      entities: [{ type: "pre", offset: 6, length: 4 }],
      reply_markup: { inline_keyboard: [[{ text: "Open", url: "https://acme.com/" }]] },
    });
  });

  it.each([
    [400, "rejected"],
    [401, "unavailable"],
    [403, "unavailable"],
    [404, "unavailable"],
    [429, "unavailable"],
    [302, "unavailable"],
    [500, "unclear"],
    [502, "unclear"],
  ])("%i is %s", async (status, expected) => {
    expect(await send(answer(status))).toEqual({ status: expected, error: `http_${status}` });
  });

  it("never passes on an error, because its text can contain the token", async () => {
    const log = (["log", "warn", "error"] as const).map((method) => vi.spyOn(console, method).mockImplementation(() => {}));
    const failing = vi.fn(async (url: string) => {
      throw new TypeError(`Invalid URL: ${url}`, { cause: new Error(url) });
    });
    const result = await send(failing);
    expect(result).toEqual({ status: "unclear", error: "no_answer" });
    expect(log.flatMap(({ mock }) => mock.calls)).toEqual([]);
    vi.restoreAllMocks();
  });

  it("counts a message as sent when only the rest of the answer is lost", async () => {
    const body = new ReadableStream({ cancel: () => Promise.reject(new Error("connection lost")) });
    expect(await send(async () => new Response(body))).toEqual({ status: "sent" });
  });

  it("waits at most 10 seconds", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const fetch = answer(200);
    await send(fetch);
    await pingHealthcheck("https://hc-ping.example/", async (_url, init) => {
      expect(init.signal).toBe(timeout.mock.results[1]!.value);
      return new Response("OK");
    });
    expect(timeout.mock.calls).toEqual([[10_000], [10_000]]);
    expect(fetch.mock.calls[0]![1].signal).toBe(timeout.mock.results[0]!.value);
    vi.restoreAllMocks();
  });

  // Cloudflare throws "Illegal invocation" when its fetch is called as a method of another object.
  it("calls fetch without an object", async () => {
    const receivers: unknown[] = [];
    await send(async function (this: unknown) {
      receivers.push(this);
      return new Response("{}");
    });
    expect(receivers).toEqual([undefined]);
  });
});

describe("pingHealthcheck", () => {
  const url = "https://hc-ping.example/secret-id";

  it.each([
    ["the right answer", async () => new Response("OK"), 0],
    ["an unknown check", async () => new Response("OK (not found)"), 1],
    ["no answer", async () => { throw new Error(`failed: ${url}`); }, 1],
  ])("doesn't throw or show the URL on %s", async (_name, fetch, warnings) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await pingHealthcheck(url, fetch);
    expect(warn).toHaveBeenCalledTimes(warnings);
    expect(JSON.stringify(warn.mock.calls)).not.toContain("secret-id");
    vi.restoreAllMocks();
  });
});

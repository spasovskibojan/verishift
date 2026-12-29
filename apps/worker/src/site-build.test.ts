import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runAndBuild } from "./site-build.ts";

const HOOK = "https://api.example/deploy_hooks/secret-id";
const PING = "https://hc-ping.example/secret-id";
const hook = vi.fn<(init: RequestInit) => Response>();
const ping = vi.fn();
const fetch = async (url: string, init: RequestInit) => {
  if (url === HOOK) return hook(init);
  ping(url);
  return new Response("OK");
};
const config = { deployHookUrl: HOOK, healthcheckUrl: PING, fetch };
const errors = vi.fn();

const NOON = "2026-12-29T12:00:25Z";
const FIRST_DAILY = "2026-12-29T03:00:25Z";
const SECOND_DAILY = "2026-12-29T03:30:25Z";
const run = (isSiteOutdated: boolean, at: string, changed = {}) =>
  runAndBuild(async () => isSiteOutdated, new Date(at), { ...config, ...changed });

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(errors);
  hook.mockImplementation(() => new Response("{}"));
});
afterEach(() => expect(JSON.stringify(errors.mock.calls)).not.toContain("secret"));

describe("runAndBuild", () => {
  it.each([
    ["a new change", true, NOON, 1],
    ["nothing new", false, NOON, 0],
    ["the first run after 03:00 UTC", false, FIRST_DAILY, 1],
    ["the second run after 03:00 UTC", false, SECOND_DAILY, 1],
    ["a new change in a daily run", true, FIRST_DAILY, 1],
    ["the run after the daily ones", false, "2026-12-29T04:00:25Z", 0],
  ])("%s", async (_name, isSiteOutdated, at, builds) => {
    await run(isSiteOutdated, at);
    expect(hook).toHaveBeenCalledTimes(builds);
    expect(ping).not.toHaveBeenCalled();
  });

  it("sends one POST and follows no redirect", async () => {
    await run(true, NOON);
    expect(hook).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ method: "POST", redirect: "manual" }));
  });

  it("builds once a day also when the run throws, and passes the error on", async () => {
    const failing = () => Promise.reject(new Error("Neon is down"));
    await expect(runAndBuild(failing, new Date(FIRST_DAILY), config)).rejects.toThrow("Neon is down");
    expect(hook).toHaveBeenCalledTimes(1);
  });

  it("builds nothing in a local run without the hook", async () => {
    await run(true, NOON, { deployHookUrl: "", healthcheckUrl: "" });
    expect(hook).not.toHaveBeenCalled();
  });
});

describe("runAndBuild: when the hook doesn't work", () => {
  const refuse = () => new Response("{}", { status: 404 });
  const crash = () => {
    throw new Error(`no answer from ${HOOK}`);
  };

  it.each([["refuses", refuse], ["doesn't answer", crash]])("never fails the run when it %s", async (_name, answer) => {
    hook.mockImplementation(answer);
    await run(true, NOON);
    expect(errors).toHaveBeenCalledTimes(1);
  });

  it("tells Healthchecks.io only after the last try of the day", async () => {
    hook.mockImplementation(refuse);
    await run(true, NOON);
    await run(false, FIRST_DAILY);
    expect(ping).not.toHaveBeenCalled();
    await run(false, SECOND_DAILY);
    expect(ping).toHaveBeenCalledExactlyOnceWith(`${PING}/fail`);
  });

  it("notices in production that the hook is missing", async () => {
    await run(false, SECOND_DAILY, { deployHookUrl: "" });
    expect(ping).toHaveBeenCalledExactlyOnceWith(`${PING}/fail`);
  });
});

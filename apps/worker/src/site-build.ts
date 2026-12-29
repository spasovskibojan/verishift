import type { FetchFn } from "@verishift/core";
import { messageOf } from "./errors.ts";
import { pingHealthcheck } from "./healthcheck.ts";

const TIMEOUT_MS = 10_000;
// Every run of this hour starts a build, so the second one repairs a first one that was missed.
const DAILY_BUILD_HOUR_UTC = 3;
const LAST_DAILY_BUILD_MINUTE = 30;

export interface SiteBuildConfig {
  // The address is the only protection of the hook, so it is never logged. Empty in local runs, which build nothing.
  deployHookUrl?: string;
  healthcheckUrl?: string;
  fetch: FetchFn;
}

// Builds the website again when the run found something new for it, and once a day. It works outside the run, whose
// requests are used up, and also when the run failed.
export async function runAndBuild(run: () => Promise<boolean>, scheduledAt: Date, config: SiteBuildConfig): Promise<void> {
  const isDaily = scheduledAt.getUTCHours() === DAILY_BUILD_HOUR_UTC;
  let isSiteOutdated = false;
  try {
    isSiteOutdated = await run();
  } finally {
    if (isSiteOutdated || isDaily) {
      const isRequested = await requestBuild(config);
      const isLastTry = isDaily && scheduledAt.getUTCMinutes() >= LAST_DAILY_BUILD_MINUTE;
      if (!isRequested && isLastTry && config.healthcheckUrl) await pingHealthcheck(`${config.healthcheckUrl}/fail`, config.fetch);
    }
  }
}

async function requestBuild({ deployHookUrl, fetch }: SiteBuildConfig): Promise<boolean> {
  if (!deployHookUrl) return false;
  try {
    const response = await fetch(deployHookUrl, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) console.error(`The website build was not started: http_${response.status}`);
    return response.ok;
  } catch (error) {
    console.error(`The website build was not started: ${messageOf(error).replaceAll(deployHookUrl, "the hook")}`);
    return false;
  }
}

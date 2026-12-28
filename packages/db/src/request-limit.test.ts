import { expect, it } from "vitest";
import { ALERT_LIMIT } from "./alerts.ts";
import { CLAIM_LIMIT } from "./lease.ts";

const CLOUDFLARE_LIMIT = 50;
// The queries of the run 6, the digest 3, reserving and judging the alerts 2, the check for stuck alerts 1, the ping 1.
const OTHER_REQUESTS = 13;
// The message, a shorter one when Telegram refuses it, and two tries to save the answer.
const REQUESTS_PER_ALERT = 4;

it("keeps the worst run within Cloudflare's limit of requests", () => {
  expect(OTHER_REQUESTS + CLAIM_LIMIT + ALERT_LIMIT * REQUESTS_PER_ALERT).toBeLessThanOrEqual(CLOUDFLARE_LIMIT);
});

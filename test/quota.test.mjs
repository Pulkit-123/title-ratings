import test from "node:test";
import assert from "node:assert/strict";
import { quotaText, readQuota } from "../src/quota.mjs";

const headers = (values) => ({ get: (name) => values[name] ?? null });
const now = Date.parse("2026-12-24T10:00:00Z");

test("lookups left come from the reply headers and expire at midnight UTC", () => {
  const quota = readQuota(headers({ "x-ratelimit-remaining": "933", "x-ratelimit-limit": "1000" }), now);
  assert.equal(quotaText(quota, now), "About 933 of 1,000");
  assert.equal(quotaText(quota, Date.parse("2026-12-25T00:01:00Z")), "Not yet");
  assert.equal(readQuota(headers({}), now), null);
  assert.equal(quotaText(null, now), "Not yet");
});

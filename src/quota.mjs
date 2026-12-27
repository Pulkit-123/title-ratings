// MDBList states on each reply how many of the day's lookups are left.
export function readQuota(headers, nowMs = Date.now()) {
  const left = headers?.get("x-ratelimit-remaining");
  if (left === null || left === undefined || left === "" || !Number.isFinite(Number(left))) return null;
  return { remaining: Number(left), limit: Number(headers.get("x-ratelimit-limit")) || null, at: nowMs };
}

// The limit starts again at 00:00 UTC, so a figure from an earlier day says nothing about today.
export function quotaText(quota, nowMs = Date.now()) {
  const today = (ms) => new Date(ms).toISOString().slice(0, 10);
  if (!quota || today(quota.at) !== today(nowMs)) return "Not yet";
  const left = Math.max(0, quota.remaining).toLocaleString("en-US");
  return quota.limit ? `About ${left} of ${quota.limit.toLocaleString("en-US")}` : `About ${left}`;
}

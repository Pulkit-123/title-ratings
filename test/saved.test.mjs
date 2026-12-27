import test from "node:test";
import assert from "node:assert/strict";
import { createSavedRatings } from "../src/saved.mjs";

function fakeArea(initial = {}) {
  const data = { ...initial };
  return {
    data,
    get: async (key) => (key === null ? { ...data } : key in data ? { [key]: data[key] } : {}),
    set: async (values) => Object.assign(data, values),
    remove: async (keys) => [].concat(keys).forEach((key) => delete data[key]),
  };
}

test("saved ratings move to their own keys, expire and clear without touching keys or picks", async () => {
  const fresh = { status: "rated", savedAt: Date.now() };
  const area = fakeArea({ savedRatings: { a: fresh, b: { status: "rated", savedAt: 0 } }, settings: { tmdbKey: "k" }, corrections: {} });
  const saved = createSavedRatings(area);
  await saved.migrate();
  assert.equal("savedRatings" in area.data, false);
  await saved.prune();
  assert.equal(await saved.count(), 1);
  assert.deepEqual(await saved.get("a"), fresh);
  await saved.clear();
  assert.equal(await saved.count(), 0);
  assert.ok(area.data.settings && area.data.corrections && area.data.ratingsClearedAt);
});

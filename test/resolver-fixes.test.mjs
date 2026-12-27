import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createResolver,
  pruneSavedRatings,
  pruneCorrections,
  RATED_TTL_MS,
  UNRATED_TTL_MS,
  STALE_RETENTION_MS,
} from "../src/resolver.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

function createMemoryStore(initial = {}) {
  const state = {
    settings: { tmdbKey: "tmdb-key", mdblistKey: "mdb-key", enabled: true, ...(initial.settings || {}) },
    saved: { ...(initial.saved || {}) },
    corrections: { ...(initial.corrections || {}) },
  };
  return {
    state,
    async getSettings() { return { ...state.settings }; },
    async getSavedRating(id) { return state.saved[id] || null; },
    async saveRating(id, entry) { state.saved[id] = entry; },
    async getCorrection(id) { return state.corrections[id] || null; },
    async saveCorrection(id, corr) { state.corrections[id] = corr; },
  };
}

test("manifest.json declares 16, 48, and 128 px PNG icons", () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, "manifest.json"), "utf8"));
  assert.deepEqual(manifest.icons, {
    16: "icons/icon16.png",
    48: "icons/icon48.png",
    128: "icons/icon128.png",
  });
});

test("default concurrency limit is 3 and duplicate in-flight lookups merge", async () => {
  let active = 0;
  let maxActive = 0;
  let searchCalls = 0;
  const gates = [];

  const clients = {
    async searchTmdbMulti(title) {
      searchCalls += 1;
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => gates.push(resolve));
      active -= 1;
      return {
        ok: true,
        results: [{ id: 1, media_type: "movie", title, release_date: "2023-01-01", vote_count: 100 }],
      };
    },
    async fetchMdblistByTmdbId() {
      return {
        ok: true,
        notFound: false,
        imdbId: "tt1234567",
        rating: { imdbRating: "8.1", imdbVotes: "100", rt: "90%", rtAudience: "92%", metascore: null, letterboxd: "3.9", title: "T", year: "2023", kind: "Film" },
      };
    },
  };

  const resolver = createResolver({ clients, store: createMemoryStore() });
  const dupA = resolver.lookupTile("dup", "Title");
  const dupB = resolver.lookupTile("dup", "Title");
  const rest = ["a", "b", "c", "d", "e"].map((id) => resolver.lookupTile(id, "Title"));

  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(active, 3, "expected exactly 3 active lookups with default concurrency");
  assert.equal(searchCalls, 3);

  let settled = false;
  const allDone = Promise.all([dupA, dupB, ...rest]).finally(() => {
    settled = true;
  });
  while (!settled) {
    while (gates.length > 0) gates.shift()();
    await new Promise((resolve) => setImmediate(resolve));
  }

  const results = await allDone;
  assert.equal(results.length, 7);
  assert.equal(maxActive, 3);
  assert.equal(searchCalls, 6, "duplicate in-flight lookup for 'dup' must share one search");
});

test("pruneSavedRatings removes expired unmatched, keeps stale rated within retention, and caps size", () => {
  const now = 10 * STALE_RETENTION_MS;
  const bucket = {
    freshUnmatched: { status: "unmatched", savedAt: now - UNRATED_TTL_MS + 1 },
    oldUnmatched: { status: "unmatched", savedAt: now - UNRATED_TTL_MS },
    staleRated: { status: "rated", savedAt: now - RATED_TTL_MS - 1000 },
    expiredRated: { status: "rated", savedAt: now - STALE_RETENTION_MS },
    staleNotRated: { status: "not_rated", savedAt: now - UNRATED_TTL_MS - 1000 },
    newestRated: { status: "rated", savedAt: now - 100 },
  };

  const pruned = pruneSavedRatings(bucket, now, 10);
  assert.deepEqual(Object.keys(pruned).sort(), [
    "freshUnmatched",
    "newestRated",
    "staleNotRated",
    "staleRated",
  ]);

  const capped = pruneSavedRatings(bucket, now, 2);
  assert.deepEqual(Object.keys(capped).sort(), ["freshUnmatched", "newestRated"]);
});

test("pruneCorrections treats picks without savedAt as recent and evicts oldest dated picks first", () => {
  const bucket = {
    legacyNoDate: { imdbId: "tt0000001" },
    legacyNoDate2: { imdbId: "tt0000005" },
    oldest: { imdbId: "tt0000002", savedAt: 10 },
    middle: { imdbId: "tt0000003", savedAt: 20 },
    newest: { imdbId: "tt0000004", savedAt: 30 },
  };

  assert.equal(Object.keys(pruneCorrections(bucket, 10)).length, 5);
  const capped = pruneCorrections(bucket, 3);
  assert.deepEqual(Object.keys(capped).sort(), ["legacyNoDate", "legacyNoDate2", "newest"]);
});

test("pickCandidate records savedAt on saved corrections", async () => {
  const store = createMemoryStore();
  const resolver = createResolver({
    clients: {
      async fetchMdblistByTmdbId() { return { ok: true, notFound: true, imdbId: "tt1234567", rating: null }; },
    },
    store,
    now: () => 42_000,
  });

  await resolver.pickCandidate("77", {
    tmdbId: 555,
    mediaType: "movie",
    kind: "Film",
    title: "Drishyam",
    year: "2015",
  });
  assert.equal(store.state.corrections["77"].savedAt, 42_000);
});

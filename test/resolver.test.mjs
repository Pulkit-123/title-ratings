import test from "node:test";
import assert from "node:assert/strict";
import {
  createResolver,
  RATED_TTL_MS,
  UNRATED_TTL_MS,
  STALE_RETENTION_MS,
  isSavedEntryFresh,
} from "../src/resolver.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;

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

function createFakeClients(overrides = {}) {
  const calls = { search: 0, mdblist: 0 };
  return {
    calls,
    async searchTmdbMulti() {
      calls.search += 1;
      if (overrides.search) return overrides.search();
      return {
        ok: true,
        results: [{ id: 101, media_type: "movie", title: "12th Fail", release_date: "2023-10-27", vote_count: 200 }],
      };
    },
    async fetchMdblistByTmdbId(mediaType, tmdbId) {
      calls.mdblist += 1;
      if (overrides.mdblist) return overrides.mdblist(mediaType, tmdbId);
      return {
        ok: true,
        notFound: false,
        imdbId: "tt23849204",
        rating: {
          imdbRating: "8.8",
          imdbVotes: "148,210",
          rt: "95%",
          rtAudience: "96%",
          metascore: "76",
          letterboxd: "4.2",
          title: "12th Fail",
          year: "2023",
          kind: "Film",
        },
      };
    },
  };
}

test("expiry: rated stays within 7-day MDBList cap and unrated lasts 1 day", () => {
  assert.equal(STALE_RETENTION_MS, 7 * DAY_MS);
  assert.ok(RATED_TTL_MS <= STALE_RETENTION_MS);
  const t0 = 1_000_000_000;
  assert.equal(isSavedEntryFresh({ status: "rated", savedAt: t0 }, t0 + RATED_TTL_MS - 1), true);
  assert.equal(isSavedEntryFresh({ status: "rated", savedAt: t0 }, t0 + RATED_TTL_MS), false);
  assert.equal(isSavedEntryFresh({ status: "not_rated", savedAt: t0 }, t0 + UNRATED_TTL_MS - 1), true);
  assert.equal(isSavedEntryFresh({ status: "not_rated", savedAt: t0 }, t0 + UNRATED_TTL_MS), false);
  assert.equal(isSavedEntryFresh({ status: "unmatched", savedAt: t0 }, t0 + UNRATED_TTL_MS), false);
});

test("fresh saved rating skips network; stale fallback works within 7 days and stops at 7 days", async () => {
  let nowMs = 5_000_000_000;
  const savedRated = {
    status: "rated",
    netflixId: "101",
    matchedTitle: "12th Fail",
    year: "2023",
    kind: "Film",
    imdbId: "tt23849204",
    imdbRating: "8.8",
    imdbVotes: "148,210",
    rt: "95%",
    rtAudience: "96%",
    metascore: null,
    letterboxd: "4.2",
    savedAt: nowMs,
    stale: false,
  };
  const store = createMemoryStore({ saved: { "101": savedRated } });
  const clients = createFakeClients({
    mdblist: async () => ({ ok: false, code: "daily_limit", source: "MDBList" }),
  });
  const resolver = createResolver({ clients, store, now: () => nowMs });

  const fresh = await resolver.lookupTile("101", "12th Fail");
  assert.equal(fresh.imdbRating, "8.8");
  assert.equal(fresh.stale, false);
  assert.equal(clients.calls.search + clients.calls.mdblist, 0);

  nowMs += RATED_TTL_MS + 1;
  const staleFallback = await resolver.lookupTile("101", "12th Fail");
  assert.equal(staleFallback.status, "rated");
  assert.equal(staleFallback.imdbRating, "8.8");
  assert.equal(staleFallback.stale, true);
  assert.deepEqual(staleFallback.refreshError, { source: "MDBList", code: "daily_limit" });
  assert.equal(store.state.saved["101"].savedAt, 5_000_000_000);

  nowMs = 5_000_000_000 + STALE_RETENTION_MS;
  const expired = await resolver.lookupTile("101", "12th Fail");
  assert.equal(expired.status, "retry_later");
  assert.equal(expired.source, "MDBList");
});

test("missing or rejected keys return setup_required; limit/offline return retry_later", async () => {
  const noTmdb = createResolver({
    clients: createFakeClients(),
    store: createMemoryStore({ settings: { tmdbKey: "", mdblistKey: "ok" } }),
  });
  assert.deepEqual(await noTmdb.lookupTile("1", "Title"), {
    status: "setup_required",
    netflixId: "1",
    source: "TMDB",
    reason: "missing_key",
  });

  const noMdblist = createResolver({
    clients: createFakeClients(),
    store: createMemoryStore({ settings: { tmdbKey: "ok", mdblistKey: "" } }),
  });
  assert.deepEqual(await noMdblist.lookupTile("2", "Title"), {
    status: "setup_required",
    netflixId: "2",
    source: "MDBList",
    reason: "missing_key",
  });

  const badTmdb = createResolver({
    clients: createFakeClients({ search: async () => ({ ok: false, code: "invalid_key", source: "TMDB" }) }),
    store: createMemoryStore(),
  });
  assert.deepEqual(await badTmdb.lookupTile("3", "Title"), {
    status: "setup_required",
    netflixId: "3",
    source: "TMDB",
    reason: "invalid_key",
  });

  const mdblistLimit = createResolver({
    clients: createFakeClients({ mdblist: async () => ({ ok: false, code: "daily_limit", source: "MDBList" }) }),
    store: createMemoryStore(),
  });
  assert.deepEqual(await mdblistLimit.lookupTile("4", "12th Fail"), {
    status: "retry_later",
    netflixId: "4",
    source: "MDBList",
    reason: "daily_limit",
  });
});

test("all-null MDBList scores save as not_rated; rated preserves rtAudience and letterboxd", async () => {
  const emptyStore = createMemoryStore();
  const emptyRes = await createResolver({
    clients: createFakeClients({ mdblist: async () => ({ ok: true, notFound: true, imdbId: "tt23849204", rating: null }) }),
    store: emptyStore,
    now: () => Date.parse("2026-01-01"),
  }).lookupTile("n1", "12th Fail");
  assert.equal(emptyRes.status, "not_rated");
  assert.equal(emptyRes.imdbId, "tt23849204");
  assert.equal(emptyStore.state.saved.n1.status, "not_rated");

  const ratedRes = await createResolver({
    clients: createFakeClients(),
    store: createMemoryStore(),
    now: () => 2000,
  }).lookupTile("r1", "12th Fail");
  assert.equal(ratedRes.status, "rated");
  assert.equal(ratedRes.rtAudience, "96%");
  assert.equal(ratedRes.letterboxd, "4.2");
});

test("correction memory saves picked TMDB ID and skips TMDB search on future lookups", async () => {
  const store = createMemoryStore();
  const seen = [];
  const clients = createFakeClients({
    mdblist: async (mediaType, tmdbId) => {
      seen.push(`${mediaType}:${tmdbId}`);
      return {
        ok: true,
        notFound: false,
        imdbId: "tt1234567",
        rating: { imdbRating: "8.2", imdbVotes: "97,400", rt: "84%", rtAudience: "89%", metascore: null, letterboxd: "3.8", title: "Drishyam", year: "2015", kind: "Film" },
      };
    },
  });
  const resolver = createResolver({ clients, store, now: () => 1000 });

  const picked = await resolver.pickCandidate("77", {
    tmdbId: 555,
    mediaType: "movie",
    kind: "Film",
    title: "Drishyam",
    year: "2015",
  });
  assert.equal(picked.status, "rated");
  assert.equal(picked.imdbRating, "8.2");
  assert.equal(store.state.corrections["77"].tmdbId, 555);
  assert.equal(store.state.corrections["77"].mediaType, "movie");

  delete store.state.saved["77"];
  const searchBefore = clients.calls.search;
  const again = await resolver.lookupTile("77", "Drishyam");
  assert.equal(again.status, "rated");
  assert.equal(clients.calls.search, searchBefore);
  // The rating is also saved under the matched title, so MDBList is asked only once.
  assert.deepEqual(seen, ["movie:555"]);
});

test("in-flight lookups merge duplicates and respect concurrency limit", async () => {
  let active = 0;
  let maxActive = 0;
  const clients = createFakeClients({
    search: async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 15));
      active -= 1;
      return {
        ok: true,
        results: [{ id: 101, media_type: "movie", title: "Title", release_date: "2023-01-01", vote_count: 10 }],
      };
    },
  });
  const resolver = createResolver({ clients, store: createMemoryStore(), maxConcurrent: 2 });

  const [dupA, dupB] = await Promise.all([
    resolver.lookupTile("same", "Title"),
    resolver.lookupTile("same", "Title"),
  ]);
  assert.equal(dupA.imdbRating, dupB.imdbRating);
  assert.equal(clients.calls.search, 1);

  await Promise.all([
    resolver.lookupTile("a", "Title"),
    resolver.lookupTile("b", "Title"),
    resolver.lookupTile("c", "Title"),
    resolver.lookupTile("d", "Title"),
    resolver.lookupTile("e", "Title"),
  ]);
  assert.ok(maxActive <= 2, `expected max concurrency <= 2, got ${maxActive}`);
});

test("the same title on a second site does not ask MDBList again, but opening it does", async () => {
  const saved = new Map();
  let asked = 0;
  const resolver = createResolver({
    store: {
      getSettings: async () => ({ tmdbKey: "t", mdblistKey: "m" }),
      getCorrection: async () => ({ tmdbId: 7, mediaType: "movie", title: "Heist" }),
      getSavedRating: async (id) => saved.get(id),
      saveRating: async (id, entry) => saved.set(id, entry),
    },
    clients: { fetchMdblistByTmdbId: async () => (asked++, { ok: true, rating: { imdbRating: "6.5" } }) },
  });
  await resolver.lookupTile("nf:1", "Heist");
  const other = await resolver.lookupTile("pv:2", "Heist");
  assert.equal(asked, 1);
  assert.deepEqual([other.netflixId, other.imdbRating], ["pv:2", "6.5"]);
  await resolver.lookupTile("pv:2", "Heist", { opened: true });
  assert.equal(asked, 2);
  await resolver.lookupTile("pv:2", "Heist", { opened: true });
  await resolver.lookupTile("z5:3", "Heist", { opened: true });
  assert.equal(asked, 2);
});

test("a year written after the name picks that release", async () => {
  const queries = [];
  const films = [2014, 2022].map((year, i) => ({ media_type: "movie", id: i + 1, title: "Yoddha", release_date: `${year}-01-01`, vote_count: 10 }));
  const memory = new Map();
  const resolver = createResolver({
    clients: {
      searchTmdbMulti: async (query) => { queries.push(query); return { ok: true, results: films }; },
      fetchMdblistByTmdbId: async () => ({ ok: true, rating: null, imdbId: null }),
    },
    store: {
      getSettings: async () => ({ tmdbKey: "a", mdblistKey: "b" }),
      getSavedRating: async (id) => memory.get(id) || null,
      saveRating: async (id, entry) => memory.set(id, entry),
      getCorrection: async () => null,
    },
  });
  const result = await resolver.lookupTile("t", "Yoddha (2014)");
  assert.equal(queries[0], "Yoddha");
  assert.equal(result.year, "2014");
});

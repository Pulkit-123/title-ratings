import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SOURCE = readFileSync(new URL("../netflix.js", import.meta.url), "utf8");

function load(elements = {}, search = "") {
  const context = {
    URL,
    URLSearchParams,
    location: { search },
    document: { querySelector: (s) => elements[s] || null, querySelectorAll: () => elements.cards || [] },
  };
  vm.runInNewContext(SOURCE, context);
  return context.nroSite;
}

const node = (attrs, found = {}, list = []) => ({
  getAttribute: (name) => attrs[name] ?? null,
  querySelector: (s) => found[s] || null,
  querySelectorAll: () => list,
});

test("reads the title ID from current and older links", () => {
  const api = load();
  assert.equal(api.idFromHref("/browse?jbv=70196154"), "70196154");
  assert.equal(api.idFromHref("/search?q=x&jbv=81134264"), "81134264");
  assert.equal(api.idFromHref("/watch/80177109?x=1"), "80177109");
  assert.equal(api.idFromHref("/browse"), "");
});

test("banner uses the title from the page script and ignores logo alt codes", () => {
  const found = {
    '[data-uia="billboard-title"] img': node({ alt: "LOGO_UNBRANDED_STACKED|abc|en" }),
    "[data-videoid]": node({ "data-videoid": "83662706" }),
  };
  const bare = load({ '[data-uia="billboard"]': node({}, found) });
  assert.equal(bare.surfaces().length, 0);
  const tagged = load({ '[data-uia="billboard"]': node({ "data-nro-title": "O.M Operation Mole" }, found) });
  const [banner] = tagged.surfaces();
  assert.equal(banner.title, "O.M Operation Mole");
  assert.equal(banner.netflixId, "83662706");
});

test("detail pop-up takes its title from the logo and its ID from the address", () => {
  const player = node({}, {}, [node({ alt: "" }), node({ alt: "Spider-Man: Brand New Day" })]);
  const modal = node({}, { '[data-uia="previewModal--player_container"]': player });
  const api = load({ '[data-uia="modal-motion-container-DETAIL_MODAL"]': modal }, "?jbv=82647423");
  const [popup] = api.surfaces();
  assert.equal(popup.title, "Spider-Man: Brand New Day");
  assert.equal(popup.netflixId, "82647423");
});

test("year, type and cast narrow same-name titles", async () => {
  const { matchTitle } = await import("../src/match.mjs");
  const item = (id, type, date, votes) => ({ id, media_type: type, name: "Unforgettable", title: "Unforgettable", first_air_date: date, release_date: date, vote_count: votes });
  const results = [item(1, "movie", "2017-04-20", 900), item(2, "tv", "2011-09-20", 300)];
  assert.equal(matchTitle("Unforgettable", results).status, "unmatched");
  const series = matchTitle("Unforgettable", results, { kind: "Series", year: "2015" });
  assert.equal(series.candidate.tmdbId, 2);
  const film = matchTitle("Unforgettable", results, { kind: "Film", year: "2017" });
  assert.equal(film.candidate.tmdbId, 1);
});

test("cast settles two films of one name and one year", async () => {
  const { createResolver } = await import("../src/resolver.mjs");
  const film = (id) => ({ id, media_type: "movie", title: "Drishyam", release_date: "2015-01-01", vote_count: 100 });
  const saved = {};
  const resolver = createResolver({
    clients: {
      searchTmdbMulti: async () => ({ ok: true, results: [film(1), film(2)] }),
      fetchTmdbCast: async (type, id) => ({ ok: true, names: id === 2 ? ["Ajay Devgn"] : ["Mohanlal"] }),
      fetchMdblistByTmdbId: async (type, id) => ({ ok: true, imdbId: `tt${id}`, rating: { imdbRating: "8.2" } }),
    },
    store: {
      getSettings: async () => ({ tmdbKey: "t", mdblistKey: "m" }),
      getCorrection: async () => null,
      getSavedRating: async (id) => saved[id],
      saveRating: async (id, entry) => { saved[id] = entry; },
    },
  });
  assert.equal((await resolver.lookupTile("9", "Drishyam")).status, "unmatched");
  const settled = await resolver.lookupTile("9", "Drishyam", { cast: ["Ajay Devgn"] });
  assert.equal(settled.imdbId, "tt2");
});

test("edition names are dropped and subtitles can be cut", async () => {
  const { baseTitle, headTitle } = await import("../src/match.mjs");
  assert.equal(baseTitle("Dhurandhar The Revenge (Raw & Undekha)"), "Dhurandhar The Revenge");
  assert.equal(baseTitle("Dhurandhar (Raw & Undekha)"), "Dhurandhar");
  assert.equal(baseTitle("Uncut Gems"), "Uncut Gems");
  assert.equal(headTitle("Prahaar - The Nikam Story"), "Prahaar");
  assert.equal(headTitle("Mo"), "");
});

test("a differently spelled name needs two shared cast members", async () => {
  const { createResolver } = await import("../src/resolver.mjs");
  const saved = {};
  const resolver = createResolver({
    clients: {
      searchTmdbMulti: async (query) => ({ ok: true, results: query === "Prahaar" ? [{ id: 7, media_type: "movie", title: "Nikam", release_date: "2026-01-01" }] : [] }),
      fetchTmdbCast: async () => ({ ok: true, names: ["Rajkummar Rao", "Wamiqa Gabbi"] }),
      fetchMdblistByTmdbId: async () => ({ ok: true, imdbId: "tt7", rating: { imdbRating: "7.0" } }),
    },
    store: {
      getSettings: async () => ({ tmdbKey: "t", mdblistKey: "m" }),
      getCorrection: async () => null,
      getSavedRating: async (id) => saved[id],
      saveRating: async (id, entry) => { saved[id] = entry; },
    },
  });
  const one = await resolver.lookupTile("1", "Prahaar - The Nikam Story", { cast: ["Rajkummar Rao"] });
  assert.equal(one.status, "unmatched");
  const two = await resolver.lookupTile("2", "Prahaar - The Nikam Story", { cast: ["Rajkummar Rao", "Wamiqa Gabbi"] });
  assert.equal(two.imdbId, "tt7");
});

test("details from opening a title are used after a hover showed less", async () => {
  const { createResolver } = await import("../src/resolver.mjs");
  const film = (id, date) => ({ id, media_type: "movie", title: "Heist", release_date: date, vote_count: 100 });
  const saved = {};
  const resolver = createResolver({
    clients: {
      searchTmdbMulti: async () => ({ ok: true, results: [film(1, "2001-11-09"), film(2, "2015-11-13")] }),
      fetchTmdbCast: async () => ({ ok: true, names: [] }),
      fetchMdblistByTmdbId: async (type, id) => ({ ok: true, imdbId: `tt${id}`, rating: { imdbRating: "6.5" } }),
    },
    store: {
      getSettings: async () => ({ tmdbKey: "t", mdblistKey: "m" }),
      getCorrection: async () => null,
      getSavedRating: async (id) => saved[id],
      saveRating: async (id, entry) => { saved[id] = entry; },
    },
  });
  assert.equal((await resolver.lookupTile("1", "Heist", { kind: "Film" })).status, "unmatched");
  assert.equal((await resolver.lookupTile("1", "Heist", { kind: "Film", year: "2001" })).imdbId, "tt1");
  assert.equal((await resolver.lookupTile("2", "Heist", { upcoming: true })).status, "upcoming");
  assert.equal((await resolver.lookupTile("2", "Heist")).status, "upcoming");
});

test("language tags and other database names are understood", async () => {
  const { baseTitle, languageOf } = await import("../src/match.mjs");
  assert.equal(baseTitle("Beast (Tamil)"), "Beast");
  assert.equal(baseTitle("Baahubali: The Beginning (Spanish Version)"), "Baahubali: The Beginning");
  assert.equal(languageOf("Doctor (Tamil)"), "ta");
  const { createResolver } = await import("../src/resolver.mjs");
  const film = (id, title, lang) => ({ id, media_type: "movie", title, original_language: lang, release_date: "2022-01-01", vote_count: 100 });
  const saved = {};
  const resolver = createResolver({
    clients: {
      searchTmdbMulti: async (query) => ({ ok: true, results: query === "Beast" ? [film(1, "Beast", "en"), film(2, "Beast", "ta")] : [film(3, "Lost Ladies", "hi")] }),
      fetchTmdbTitles: async () => ({ ok: true, titles: ["Laapataa Ladies"] }),
      fetchMdblistByTmdbId: async (type, id) => ({ ok: true, imdbId: `tt${id}`, rating: { imdbRating: "7.0" } }),
    },
    store: {
      getSettings: async () => ({ tmdbKey: "t", mdblistKey: "m" }),
      getCorrection: async () => null,
      getSavedRating: async (id) => saved[id],
      saveRating: async (id, entry) => { saved[id] = entry; },
    },
  });
  assert.equal((await resolver.lookupTile("1", "Beast (Tamil)")).imdbId, "tt2");
  assert.equal((await resolver.lookupTile("2", "Laapataa Ladies")).imdbId, "tt3");
});

test("a common name is found by language or year when the mixed search misses it", async () => {
  const { createResolver } = await import("../src/resolver.mjs");
  const film = (id, lang, votes) => ({ id, media_type: "movie", title: "Doctor", original_language: lang, release_date: "2021-10-09", vote_count: votes });
  const saved = {};
  const resolver = createResolver({
    clients: {
      searchTmdbMulti: async () => ({ ok: true, results: [film(1, "en", 50), film(2, "en", 40)] }),
      searchTmdbType: async (type, q, key, { page }) => ({ ok: true, results: page === 1 ? [film(1, "en", 50), film(3, "ta", 500)] : [] }),
      fetchMdblistByTmdbId: async (type, id) => ({ ok: true, imdbId: `tt${id}`, rating: { imdbRating: "7.4" } }),
    },
    store: {
      getSettings: async () => ({ tmdbKey: "t", mdblistKey: "m" }),
      getCorrection: async () => null,
      getSavedRating: async (id) => saved[id],
      saveRating: async (id, entry) => { saved[id] = entry; },
    },
  });
  assert.equal((await resolver.lookupTile("1", "Doctor (Tamil)")).imdbId, "tt3");
  assert.equal((await resolver.lookupTile("2", "Doctor (Telugu)")).status, "unmatched");
  assert.equal((await resolver.lookupTile("2", "Doctor (Telugu)", { year: "2021", kind: "Film" })).imdbId, "tt3");
});

test("MyAnimeList scores are read from MDBList", async () => {
  const { parseMdblistPayload } = await import("../src/clients.mjs");
  const parsed = parseMdblistPayload({ ratings: [{ source: "myanimelist", value: 8.62, votes: 3100000 }] });
  assert.equal(parsed.rating.mal, "8.6");
  assert.equal(parsed.rating.malVotes, "3,100,000");
});

test("other spellings match, and vote counts and extra sources are read", async () => {
  const { matchTitle } = await import("../src/match.mjs");
  const film = (title) => [{ id: 1, media_type: "movie", title, release_date: "1996-11-10", vote_count: 10 }];
  assert.equal(matchTitle("Avvai Shanmughi", film("Avvai Shanmugi")).status, "matched");
  assert.equal(matchTitle("Love, Scam aur Dhoka: The Story", film("Love Scam Aur Dhokha: The Story")).status, "matched");
  assert.equal(matchTitle("Heat", film("Het")).status, "unmatched");
  const { parseMdblistPayload } = await import("../src/clients.mjs");
  const { rating } = parseMdblistPayload({ ratings: [{ source: "tomatoes", value: 95, votes: 22 }, { source: "trakt", value: 87, votes: 19100 }] });
  assert.deepEqual(rating.votes, { rt: "22", trakt: "19,100" });
  assert.equal(rating.trakt, "87%");
});

test("a spelling the search rejects is retried in other forms", async () => {
  const { createResolver } = await import("../src/resolver.mjs");
  const film = (title) => ({ id: 5, media_type: "movie", title, release_date: "1996-11-10", vote_count: 10 });
  const answers = { "Avvai Shanmugi": [film("Avvai Shanmugi")], "Love, Scam aur": [film("Love Scam Aur Dhokha: The Story")] };
  const saved = {};
  const resolver = createResolver({
    clients: {
      searchTmdbMulti: async (query) => ({ ok: true, results: answers[query] || [] }),
      fetchMdblistByTmdbId: async () => ({ ok: true, imdbId: "tt5", rating: { imdbRating: "7.9" } }),
    },
    store: {
      getSettings: async () => ({ tmdbKey: "t", mdblistKey: "m" }),
      getCorrection: async () => null,
      getSavedRating: async (id) => saved[id],
      saveRating: async (id, entry) => { saved[id] = entry; },
    },
  });
  assert.equal((await resolver.lookupTile("1", "Avvai Shanmughi")).imdbId, "tt5");
  assert.equal((await resolver.lookupTile("2", "Love, Scam aur Dhoka: The Story")).imdbId, "tt5");
});

test("saved ratings are reused until opened or expired", async () => {
  const { createResolver } = await import("../src/resolver.mjs");
  let clock = Date.parse("2026-01-01");
  let calls = 0;
  const saved = {};
  const resolver = createResolver({
    now: () => clock,
    clients: {
      searchTmdbMulti: async () => ({ ok: true, results: [{ id: 9, media_type: "movie", title: "Heist", release_date: "2001-11-09", vote_count: 9 }] }),
      fetchMdblistByTmdbId: async () => ({ ok: true, imdbId: "tt9", rating: { imdbRating: String(++calls) } }),
    },
    store: {
      getSettings: async () => ({ tmdbKey: "t", mdblistKey: "m" }),
      getCorrection: async () => null,
      getSavedRating: async (id) => saved[id],
      saveRating: async (id, entry) => { saved[id] = entry; },
    },
  });
  await resolver.lookupTile("1", "Heist");
  await resolver.lookupTile("1", "Heist");
  assert.equal(calls, 1);
  await resolver.lookupTile("1", "Heist", { opened: true, year: "2001" });
  await resolver.lookupTile("1", "Heist", { opened: true, year: "2001" });
  assert.equal(calls, 2);
  clock += 7 * 24 * 60 * 60 * 1000;
  await resolver.lookupTile("1", "Heist");
  assert.equal(calls, 3);
});

test("Prime Video cards give title, type and id", async () => {
  const context = { URL };
  const link = { getAttribute: (n) => (n === "href" ? "/detail/0HQ93IVR84/ref=x" : null), closest: () => null };
  const article = {
    getAttribute: (n) => ({ "data-card-title": "Call Me Bae - Season 2", "data-card-entity-type": "TV Show" })[n] || null,
    querySelector: (s) => (s.startsWith("a[") ? link : null),
  };
  context.location = { pathname: "/" };
  context.document = { querySelectorAll: () => [article] };
  vm.runInNewContext(readFileSync(new URL("../primevideo.js", import.meta.url), "utf8"), context);
  const [tile] = context.nroSite.surfaces();
  assert.equal(tile.title, "Call Me Bae");
  assert.equal(tile.netflixId, "pv:0HQ93IVR84");
  assert.equal(tile.hints.kind, "Series");
});

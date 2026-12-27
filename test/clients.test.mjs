import test from "node:test";
import assert from "node:assert/strict";
import { createClients, isTmdbV4Token, parseMdblistPayload } from "../src/clients.mjs";

const FAKE_V4_TOKEN = "eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJ0ZXN0In0.signature1234567890";

function fakeResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return body;
    },
  };
}

test("TMDB client uses api_key for v3 keys and Bearer header for v4 tokens", async () => {
  assert.equal(isTmdbV4Token("abc123v3key"), false);
  assert.equal(isTmdbV4Token(FAKE_V4_TOKEN), true);

  const calls = [];
  const clients = createClients(async (url, opts) => {
    calls.push({ url, opts });
    return fakeResponse({ results: [{ id: 1, media_type: "movie", title: "12th Fail" }] });
  });

  const v3Res = await clients.searchTmdbMulti("12th Fail", "my-v3-key");
  assert.equal(v3Res.ok, true);
  assert.match(calls[0].url, /api_key=my-v3-key/);
  assert.equal(calls[0].opts.headers.Authorization, undefined);

  const v4Res = await clients.searchTmdbMulti("12th Fail", FAKE_V4_TOKEN);
  assert.equal(v4Res.ok, true);
  assert.doesNotMatch(calls[1].url, /api_key=/);
  assert.equal(calls[1].opts.headers.Authorization, `Bearer ${FAKE_V4_TOKEN}`);
});

test("TMDB client maps missing key, 401, 429, 500, offline, and bad JSON", async () => {
  const missing = await createClients(async () => {
    throw new Error("should not fetch");
  }).searchTmdbMulti("Dune", "  ");
  assert.deepEqual({ code: missing.code, source: missing.source }, { code: "missing_key", source: "TMDB" });

  const unauthorized = await createClients(async () => fakeResponse({}, 401)).searchTmdbMulti("Dune", "k");
  assert.equal(unauthorized.code, "invalid_key");
  assert.equal(unauthorized.source, "TMDB");

  const rateLimit = await createClients(async () => fakeResponse({}, 429)).searchTmdbMulti("Dune", "k");
  assert.equal(rateLimit.code, "rate_limit");

  const serverErr = await createClients(async () => fakeResponse({}, 503)).searchTmdbMulti("Dune", "k");
  assert.equal(serverErr.code, "source_down");

  const offline = await createClients(async () => {
    throw new TypeError("Failed to fetch");
  }).searchTmdbMulti("Dune", "k");
  assert.equal(offline.code, "offline");

  const badJson = await createClients(async () => ({
    ok: true,
    status: 200,
    async json() {
      throw new SyntaxError("Unexpected token");
    },
  })).searchTmdbMulti("Dune", "k");
  assert.equal(badJson.code, "source_down");
});

test("MDBList client calls /tmdb/{movie|show}/{tmdbId}/ and parses all rating sources", async () => {
  const urls = [];
  const clients = createClients(async (url) => {
    urls.push(url);
    return fakeResponse({
      imdb_id: "tt23849204",
      title: "12th Fail",
      year: 2023,
      type: "movie",
      ratings: [
        { source: "imdb", value: 8.8, score: 88, votes: 148210 },
        { source: "tomatoes", value: 95, score: 95 },
        { source: "popcorn", value: 96, score: 96 },
        { source: "metacritic", value: 76, score: 76 },
        { source: "letterboxd", value: 4.2, score: 84 },
        { source: "trakt", value: 85, score: 85 },
      ],
    });
  });

  const res = await clients.fetchMdblistByTmdbId("movie", 12345, "mdb-key");
  assert.equal(urls[0], "https://api.mdblist.com/tmdb/movie/12345/?apikey=mdb-key");
  assert.equal(res.ok, true);
  assert.equal(res.notFound, false);
  assert.equal(res.imdbId, "tt23849204");
  assert.deepEqual(res.rating, {
    imdbRating: "8.8",
    imdbVotes: "148,210",
    rt: "95%",
    rtAudience: "96%",
    metascore: "76",
    letterboxd: "4.2",
    trakt: "85%",
    title: "12th Fail",
    year: "2023",
    kind: "Film",
  });

  await clients.fetchMdblistByTmdbId("tv", 99, "mdb-key");
  assert.equal(urls[1], "https://api.mdblist.com/tmdb/show/99/?apikey=mdb-key");
});

test("parseMdblistPayload reads audience alias, maps show to Series, and ignores null scores", () => {
  const show = parseMdblistPayload({
    imdb_id: "invalid-id",
    title: "The Family Man",
    year: 2019,
    type: "show",
    ratings: [
      { source: "imdb", value: null, score: null, votes: 0 },
      { source: "audience", value: 91, score: 91 },
      { source: "letterboxd", value: 9.9, score: 99 },
    ],
  });
  assert.equal(show.ok, true);
  assert.equal(show.imdbId, null);
  assert.equal(show.notFound, false);
  assert.deepEqual(show.rating, {
    imdbRating: null,
    imdbVotes: null,
    rt: null,
    rtAudience: "91%",
    metascore: null,
    letterboxd: null,
    title: "The Family Man",
    year: "2019",
    kind: "Series",
  });

  const empty = parseMdblistPayload({
    imdb_id: "tt1234567",
    title: "New Title",
    year: 2026,
    type: "movie",
    ratings: [{ source: "imdb", value: null, score: null, votes: null }],
  });
  assert.deepEqual(empty, { ok: true, notFound: true, imdbId: "tt1234567", rating: null });
});

test("MDBList client maps errors and tests key via /user", async () => {
  const missing = await createClients(async () => {
    throw new Error("should not fetch");
  }).fetchMdblistByTmdbId("movie", 1, "  ");
  assert.deepEqual({ code: missing.code, source: missing.source }, { code: "missing_key", source: "MDBList" });

  const badType = await createClients(async () => fakeResponse({})).fetchMdblistByTmdbId("person", 1, "k");
  assert.equal(badType.code, "source_down");

  const forbidden = await createClients(async () => fakeResponse({}, 403)).fetchMdblistByTmdbId("movie", 1, "bad");
  assert.equal(forbidden.code, "invalid_key");
  assert.equal(forbidden.source, "MDBList");

  const limit = await createClients(async () => fakeResponse({}, 429)).fetchMdblistByTmdbId("movie", 1, "ok");
  assert.equal(limit.code, "daily_limit");
  assert.equal(limit.source, "MDBList");

  const offline = await createClients(async () => {
    throw new TypeError("Failed to fetch");
  }).fetchMdblistByTmdbId("movie", 1, "ok");
  assert.equal(offline.code, "offline");

  const testedUrls = [];
  const okTest = await createClients(async (url) => {
    testedUrls.push(url);
    return fakeResponse({ username: "tester" });
  }).testMdblistKey("mdb-test");
  assert.equal(testedUrls[0], "https://api.mdblist.com/user?apikey=mdb-test");
  assert.deepEqual(okTest, { ok: true, source: "MDBList" });

  const jsonErr = await createClients(async () =>
    fakeResponse({ response: false, error: "Invalid API key" })
  ).testMdblistKey("bad");
  assert.equal(jsonErr.ok, false);
  assert.equal(jsonErr.code, "invalid_key");
});

import test from "node:test";
import assert from "node:assert/strict";
import { createClients } from "../src/clients.mjs";

const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const entry = (id, score) => ({ ids: { tmdb: id, imdb: `tt${id}` }, ratings: [{ source: "imdb", value: score }] });

test("lookups made together go out as one request", async () => {
  const calls = [];
  const clients = createClients(async (url, init) => {
    calls.push([url, init?.method || "GET", init?.body]);
    return reply(init?.method === "POST" ? [entry(2, 7.2), entry(1, 6.1)] : { ratings: [] });
  }, { batchMs: 5 });
  const [a, b, c] = await Promise.all([1, 2, 3].map((id) => clients.fetchMdblistByTmdbId("movie", id, "k")));
  // One group request, then the one title the reply left out is checked on its own.
  assert.deepEqual(calls.map((call) => call[1]), ["POST", "GET"]);
  assert.equal(calls[0][1], "POST");
  assert.deepEqual(JSON.parse(calls[0][2]), { ids: [1, 2, 3] });
  assert.equal(a.rating.imdbRating, "6.1");
  assert.equal(b.imdbId, "tt2");
  assert.equal(c.notFound, true);
});

test("after the daily limit nothing more is sent for a while", async () => {
  let calls = 0;
  const clients = createClients(async () => (calls++, reply({}, 429)), { batchMs: 5 });
  assert.equal((await clients.fetchMdblistByTmdbId("movie", 1, "k")).code, "daily_limit");
  assert.equal((await clients.fetchMdblistByTmdbId("movie", 2, "k")).code, "daily_limit");
  assert.equal(calls, 1);
});

test("a reply that cannot be matched to ids falls back to single requests", async () => {
  const calls = [];
  const clients = createClients(async (url, init) => {
    calls.push(init?.method || "GET");
    return reply(init?.method === "POST" ? [{ title: "x" }] : entry(1, 8));
  }, { batchMs: 5 });
  await Promise.all([1, 2].map((id) => clients.fetchMdblistByTmdbId("tv", id, "k")));
  assert.deepEqual(calls, ["POST", "GET", "GET"]);
});

test("a burst limit is not reported as the daily limit", async () => {
  const clients = createClients(async () => reply({ error: "API rate limit exceeded!" }, 429), { batchMs: 5 });
  assert.equal((await clients.fetchMdblistByTmdbId("movie", 1, "k")).code, "rate_limit");
});

import { createMdblistBatcher } from "./batch.mjs";
const TMDB_BASE = "https://api.themoviedb.org/3";
const MDBLIST_BASE = "https://api.mdblist.com";

function fail(code, source, message = "") {
  return { ok: false, code, source, message };
}

function cleanValue(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toUpperCase() === "N/A") return null;
  return trimmed;
}

function parseNumber(raw) {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  const cleaned = cleanValue(raw);
  if (!cleaned) return null;
  const num = Number.parseFloat(cleaned.replace(/%$/, "").replace(/,/g, ""));
  return Number.isFinite(num) ? num : null;
}

function formatBounded(raw, min, max, format) {
  const num = parseNumber(raw);
  if (num === null || num < min || num > max) return null;
  return format(num);
}

const formatImdb = (raw) => formatBounded(raw, 0, 10, (n) => n.toFixed(1));
const formatPercent = (raw) => formatBounded(raw, 0, 100, (n) => `${Math.round(n)}%`);
const formatMetascore = (raw) => formatBounded(raw, 0, 100, (n) => String(Math.round(n)));
const formatLetterboxd = (raw) => formatBounded(raw, 0, 5, (n) => n.toFixed(1));

function formatVotes(raw) {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw > 0 ? Math.round(raw).toLocaleString("en-US") : null;
  }
  const cleaned = cleanValue(raw);
  return cleaned && /\d/.test(cleaned) ? cleaned : null;
}

function parseYear(raw) {
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 1800 && raw <= 2999) {
    return String(raw);
  }
  const cleaned = cleanValue(raw);
  return cleaned ? cleaned.match(/^\d{4}/)?.[0] || cleaned : "";
}

function parseImdbId(raw) {
  const cleaned = cleanValue(raw);
  return cleaned && /^tt\d+$/.test(cleaned) ? cleaned : null;
}

export function isTmdbV4Token(rawKey) {
  const key = (rawKey || "").trim();
  return key.split(".").length === 3 && key.length > 40;
}

function buildTmdbRequest(path, params, rawKey) {
  const key = (rawKey || "").trim();
  if (!key) return { error: fail("missing_key", "TMDB", "TMDB key missing") };
  const url = new URL(`${TMDB_BASE}${path}`);
  for (const [name, value] of Object.entries(params)) {
    url.searchParams.set(name, String(value));
  }
  const headers = { Accept: "application/json" };
  if (isTmdbV4Token(key)) {
    headers.Authorization = `Bearer ${key}`;
  } else {
    url.searchParams.set("api_key", key);
  }
  return { url: url.toString(), headers };
}

function mapHttpError(status, source) {
  if (status === 401 || status === 403) return fail("invalid_key", source);
  if (status === 429) {
    return fail(source === "MDBList" ? "daily_limit" : "rate_limit", source);
  }
  return fail("source_down", source, `HTTP ${status}`);
}

async function fetchJson(fetchImpl, url, options, source) {
  let response;
  try {
    response = await fetchImpl(url, options);
  } catch (err) {
    return fail("offline", source, err instanceof Error ? err.message : "");
  }
  if (!response.ok) {
    if (response.status === 429 && source === "MDBList") {
      // The same code covers the daily cap and a five-minute burst cap; the message tells them apart.
      const body = await response.json().catch(() => null);
      if (/rate limit/i.test(body?.error || "")) return fail("rate_limit", source);
    }
    return mapHttpError(response.status, source);
  }
  try {
    const data = await response.json();
    return { ok: true, data };
  } catch {
    return fail("source_down", source, "Invalid JSON response");
  }
}

function classifyMdblistError(rawMessage) {
  const message = String(rawMessage || "");
  const lower = message.toLowerCase();
  if (lower.includes("invalid") && lower.includes("key")) return fail("invalid_key", "MDBList", message);
  if (lower.includes("limit")) return fail("daily_limit", "MDBList", message);
  if (lower.includes("not found")) return { ok: true, notFound: true, imdbId: null, rating: null };
  return fail("source_down", "MDBList", message);
}

// Vote counts for the other sources, and the sources only the full view shows.
const VOTE_NAMES = { tomatoes: "rt", popcorn: "rtAudience", audience: "rtAudience", metacritic: "metascore", letterboxd: "letterboxd", trakt: "trakt", tmdb: "tmdb", rogerebert: "ebert" };

function addExtras(acc, source, item, raw) {
  const name = VOTE_NAMES[source];
  if (!name) return;
  const votes = formatVotes(item?.votes);
  if (votes) acc.votes = { ...acc.votes, [name]: votes };
  if (source !== "trakt" && source !== "tmdb" && source !== "rogerebert") return;
  if (!(Number(item?.value) > 0)) return;
  acc[name] = source === "rogerebert" ? `${item.value}/4` : formatPercent(raw);
}

function applyRatingEntry(acc, item) {
  const source = typeof item?.source === "string" ? item.source.trim().toLowerCase() : "";
  const raw = item?.value ?? item?.score;
  addExtras(acc, source, item, raw);
  if (source === "imdb") {
    acc.imdbRating = acc.imdbRating ?? formatImdb(item?.value);
    acc.imdbVotes = acc.imdbVotes ?? formatVotes(item?.votes);
  } else if (source === "tomatoes") {
    acc.rt = acc.rt ?? formatPercent(raw);
  } else if (source === "popcorn" || source === "audience") {
    acc.rtAudience = acc.rtAudience ?? formatPercent(raw);
  } else if (source === "metacritic") {
    acc.metascore = acc.metascore ?? formatMetascore(raw);
  } else if (source === "letterboxd") {
    acc.letterboxd = acc.letterboxd ?? formatLetterboxd(item?.value);
  } else if (source === "myanimelist" || source === "mal") {
    // MyAnimeList scores anime out of 10, like IMDb.
    acc.mal = acc.mal ?? formatImdb(item?.value);
    acc.malVotes = acc.malVotes ?? formatVotes(item?.votes);
  }
}

function extractMdblistRatings(ratings) {
  const acc = { imdbRating: null, imdbVotes: null, rt: null, rtAudience: null, metascore: null, letterboxd: null };
  if (!Array.isArray(ratings)) return acc;
  for (const item of ratings) {
    if (item && typeof item === "object") applyRatingEntry(acc, item);
  }
  return acc;
}

export function parseMdblistPayload(data) {
  if (!data || typeof data !== "object") {
    return fail("source_down", "MDBList", "Empty MDBList response");
  }
  if (data.response === false || typeof data.error === "string") {
    return classifyMdblistError(data.error || data.message);
  }
  const scores = extractMdblistRatings(data.ratings);
  const imdbId = parseImdbId(data.imdb_id);
  const hasAnyScore = Boolean(
    scores.imdbRating || scores.rt || scores.rtAudience || scores.metascore || scores.letterboxd || scores.mal
  );
  const kind = data.type === "show" || data.type === "series" ? "Series" : "Film";
  return {
    ok: true,
    notFound: !hasAnyScore,
    imdbId,
    rating: hasAnyScore
      ? {
          ...scores,
          title: cleanValue(data.title) || "",
          year: parseYear(data.year),
          kind,
        }
      : null,
  };
}

async function searchTmdbMulti(fetchImpl, title, tmdbKey) {
  const req = buildTmdbRequest("/search/multi", { query: title, include_adult: "false" }, tmdbKey);
  if (req.error) return req.error;
  const res = await fetchJson(fetchImpl, req.url, { headers: req.headers }, "TMDB");
  if (!res.ok) return res;
  const results = Array.isArray(res.data?.results) ? res.data.results : [];
  return { ok: true, results };
}

async function fetchMdblistByTmdbId(fetchImpl, mediaType, tmdbId, mdblistKey) {
  const key = (mdblistKey || "").trim();
  if (!key) return fail("missing_key", "MDBList", "MDBList key missing");
  const segment = mediaType === "movie" ? "movie" : mediaType === "tv" ? "show" : null;
  if (!segment) return fail("source_down", "MDBList", "Unsupported media type");
  const idStr = String(tmdbId ?? "").trim();
  if (!/^\d+$/.test(idStr)) return fail("source_down", "MDBList", "Invalid TMDB ID");
  const url = new URL(`${MDBLIST_BASE}/tmdb/${segment}/${idStr}/`);
  url.searchParams.set("apikey", key);
  const res = await fetchJson(fetchImpl, url.toString(), { headers: { Accept: "application/json" } }, "MDBList");
  if (!res.ok) return res;
  return parseMdblistPayload(res.data);
}

async function fetchTmdbCast(fetchImpl, mediaType, tmdbId, tmdbKey) {
  const credits = mediaType === "tv" ? "aggregate_credits" : "credits";
  const req = buildTmdbRequest(`/${mediaType === "tv" ? "tv" : "movie"}/${Number(tmdbId)}/${credits}`, {}, tmdbKey);
  if (req.error) return req.error;
  const res = await fetchJson(fetchImpl, req.url, { headers: req.headers }, "TMDB");
  if (!res.ok) return res;
  return { ok: true, names: (res.data?.cast || []).map((person) => String(person?.name || "")) };
}

async function fetchTmdbTitles(fetchImpl, mediaType, tmdbId, tmdbKey) {
  const req = buildTmdbRequest(`/${mediaType === "tv" ? "tv" : "movie"}/${Number(tmdbId)}/alternative_titles`, {}, tmdbKey);
  if (req.error) return req.error;
  const res = await fetchJson(fetchImpl, req.url, { headers: req.headers }, "TMDB");
  if (!res.ok) return res;
  const list = res.data?.titles || res.data?.results || [];
  return { ok: true, titles: list.map((entry) => String(entry?.title || "")) };
}

// Films or series only, for when the mixed search's first page misses a common name.
async function searchTmdbType(fetchImpl, mediaType, title, tmdbKey, { year, page = 1 } = {}) {
  const params = { query: title, include_adult: "false", page };
  if (year) params.year = year;
  const req = buildTmdbRequest(`/search/${mediaType === "tv" ? "tv" : "movie"}`, params, tmdbKey);
  if (req.error) return req.error;
  const res = await fetchJson(fetchImpl, req.url, { headers: req.headers }, "TMDB");
  if (!res.ok) return res;
  const results = Array.isArray(res.data?.results) ? res.data.results : [];
  return { ok: true, results: results.map((item) => ({ ...item, media_type: mediaType })) };
}

async function fetchMdblistMany(fetchImpl, mediaType, ids, mdblistKey) {
  const segment = mediaType === "tv" ? "show" : "movie";
  const url = new URL(`${MDBLIST_BASE}/tmdb/${segment}/`);
  url.searchParams.set("apikey", mdblistKey.trim());
  const init = { method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify({ ids: ids.map(Number) }) };
  const res = await fetchJson(fetchImpl, url.toString(), init, "MDBList");
  if (!res.ok) return res;
  const items = Array.isArray(res.data) ? res.data : [];
  const byId = new Map();
  for (const item of items) {
    const id = item?.ids?.tmdb ?? item?.tmdb_id ?? item?.tmdbid;
    if (id != null) byId.set(String(id), parseMdblistPayload({ ...item, imdb_id: item.imdb_id || item.ids?.imdb }));
  }
  return { ok: true, byId };
}

async function testTmdbKey(fetchImpl, tmdbKey) {
  const req = buildTmdbRequest("/configuration", {}, tmdbKey);
  if (req.error) return req.error;
  const res = await fetchJson(fetchImpl, req.url, { headers: req.headers }, "TMDB");
  return res.ok ? { ok: true, source: "TMDB" } : res;
}

async function testMdblistKey(fetchImpl, mdblistKey) {
  const key = (mdblistKey || "").trim();
  if (!key) return fail("missing_key", "MDBList", "MDBList key missing");
  const url = new URL(`${MDBLIST_BASE}/user`);
  url.searchParams.set("apikey", key);
  const res = await fetchJson(fetchImpl, url.toString(), { headers: { Accept: "application/json" } }, "MDBList");
  if (!res.ok) return res;
  if (res.data?.response === false || typeof res.data?.error === "string") {
    return classifyMdblistError(res.data.error || res.data.message);
  }
  return { ok: true, source: "MDBList" };
}

export function createClients(fetchImpl = globalThis.fetch, { batchMs } = {}) {
  const loadRatings = createMdblistBatcher({
    fetchOne: (mediaType, tmdbId, key) => fetchMdblistByTmdbId(fetchImpl, mediaType, tmdbId, key),
    fetchMany: (mediaType, ids, key) => fetchMdblistMany(fetchImpl, mediaType, ids, key),
    waitMs: batchMs,
  });
  return {
    searchTmdbMulti: (title, tmdbKey) => searchTmdbMulti(fetchImpl, title, tmdbKey),
    searchTmdbType: (mediaType, title, tmdbKey, options) => searchTmdbType(fetchImpl, mediaType, title, tmdbKey, options),
    fetchTmdbTitles: (mediaType, tmdbId, tmdbKey) => fetchTmdbTitles(fetchImpl, mediaType, tmdbId, tmdbKey),
    fetchTmdbCast: (mediaType, tmdbId, tmdbKey) => fetchTmdbCast(fetchImpl, mediaType, tmdbId, tmdbKey),
    fetchMdblistByTmdbId: loadRatings,
    testTmdbKey: (tmdbKey) => testTmdbKey(fetchImpl, tmdbKey),
    testMdblistKey: (mdblistKey) => testMdblistKey(fetchImpl, mdblistKey),
  };
}

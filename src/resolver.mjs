import { baseTitle, exactMatches, fitsHints, headTitle, languageOf, looseCandidates, normaliseTitle, matchTitle, queryVariants, rankCandidates, yearOf } from "./match.mjs";

// Refresh rated entries at 6 days so stale fallback stays within MDBList's 7-day cap.
export const RATED_TTL_MS = 6 * 24 * 60 * 60 * 1000;
export const UNRATED_TTL_MS = 1 * 24 * 60 * 60 * 1000;
export const STALE_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_SAVED_RATINGS = 5000;
// Opening a title checks it again, but not more often than this.
// A title confirmed in its big view is not asked for again within this time.
export const RECHECK_ON_OPEN_MS = RATED_TTL_MS;
export const MAX_CORRECTIONS = 500;
const DEFAULT_CONCURRENCY = 3;

export function isSavedEntryFresh(entry, nowMs) {
  if (!entry || !Number.isFinite(entry.savedAt)) return false;
  const age = nowMs - entry.savedAt;
  if (age < 0) return false;
  const ttl = entry.status === "rated" ? RATED_TTL_MS : UNRATED_TTL_MS;
  return age < ttl;
}

function pruneEntries(bucket, maxEntries, shouldDrop, missingTimestamp = 0) {
  const kept = [];
  for (const [id, entry] of Object.entries(bucket || {})) {
    if (!entry || typeof entry !== "object" || shouldDrop(entry)) continue;
    kept.push([id, entry]);
  }
  if (kept.length > maxEntries) {
    kept.sort((a, b) => {
      const aTime = Number.isFinite(a[1].savedAt) ? a[1].savedAt : missingTimestamp;
      const bTime = Number.isFinite(b[1].savedAt) ? b[1].savedAt : missingTimestamp;
      if (aTime === bTime) return 0;
      return aTime < bTime ? -1 : 1;
    });
    kept.splice(0, kept.length - maxEntries);
  }
  return Object.fromEntries(kept);
}

export function pruneSavedRatings(bucket, nowMs = Date.now(), maxEntries = MAX_SAVED_RATINGS) {
  return pruneEntries(bucket, maxEntries, (entry) => {
    if (entry.status === "unmatched") return !isSavedEntryFresh(entry, nowMs);
    return !Number.isFinite(entry.savedAt) || nowMs - entry.savedAt >= STALE_RETENTION_MS;
  });
}

export function pruneCorrections(bucket, maxEntries = MAX_CORRECTIONS) {
  // Treat manual picks without savedAt as recent so legacy picks are never evicted first.
  return pruneEntries(bucket, maxEntries, () => false, Infinity);
}

// Raise when the matching rules change, so earlier "?" answers are tried again.
const HINT_RULES = 8;

// The hover preview shows less than the opened view, so details are added up across visits.
export function mergeHints(before, now) {
  return {
    year: now?.year || before?.year || "",
    kind: now?.kind || before?.kind || "",
    cast: now?.cast?.length ? now.cast : before?.cast || [],
    upcoming: Boolean(now?.upcoming || before?.upcoming),
    ...(now?.language || before?.language ? { language: now?.language || before.language } : {}),
  };
}

// True when the expanded view's details give a reason to look again at a saved answer.
function needsRecheck(saved, hints) {
  if (saved?.status === "unmatched" && saved.rules !== HINT_RULES) return true;
  if (!hints || !saved) return false;
  if (saved.status === "upcoming") return false;
  if (saved.status === "not_rated" && hints.upcoming) return true;
  if (saved.status !== "unmatched") return !fitsHints({ kind: saved.kind, year: saved.year }, hints);
  const known = saved.hints || {};
  return Boolean((hints.year && !known.year) || (hints.kind && !known.kind) ||
    (hints.cast?.length && !known.cast?.length) || (hints.upcoming && !known.upcoming));
}

export function createConcurrencyLimiter(limit = DEFAULT_CONCURRENCY) {
  let active = 0;
  const queue = [];

  function runNext() {
    while (active < limit && queue.length > 0) {
      const task = queue.shift();
      active += 1;
      task.execute().then(task.resolve, task.reject).finally(() => {
        active -= 1;
        runNext();
      });
    }
  }

  return function schedule(fn) {
    return new Promise((resolve, reject) => {
      queue.push({ execute: fn, resolve, reject });
      runNext();
    });
  };
}

function toFailureResult(netflixId, err) {
  if (err.code === "missing_key" || err.code === "invalid_key") {
    return { status: "setup_required", netflixId, source: err.source, reason: err.code };
  }
  return { status: "retry_later", netflixId, source: err.source, reason: err.code };
}

function checkMissingKey(settings) {
  if (!(settings.tmdbKey || "").trim()) return { code: "missing_key", source: "TMDB" };
  if (!(settings.mdblistKey || "").trim()) return { code: "missing_key", source: "MDBList" };
  return null;
}

function buildNotRated(netflixId, meta, imdbId, savedAt) {
  return {
    status: meta.releaseDate && Date.parse(meta.releaseDate) > savedAt ? "upcoming" : "not_rated",
    netflixId,
    matchedTitle: meta.title,
    year: meta.year || "",
    kind: meta.kind || "Film",
    imdbId: imdbId || null,
    savedAt,
  };
}

function buildRated(netflixId, meta, imdbId, rating, savedAt) {
  return {
    status: "rated",
    netflixId,
    matchedTitle: meta.title || rating.title,
    year: meta.year || rating.year || "",
    kind: meta.kind || rating.kind || "Film",
    imdbId,
    imdbRating: rating.imdbRating,
    imdbVotes: rating.imdbVotes,
    rt: rating.rt,
    rtAudience: rating.rtAudience || null,
    metascore: rating.metascore,
    letterboxd: rating.letterboxd || null,
    mal: rating.mal || null,
    malVotes: rating.malVotes || null,
    votes: rating.votes || null,
    trakt: rating.trakt || null,
    tmdb: rating.tmdb || null,
    ebert: rating.ebert || null,
    savedAt,
    stale: false,
  };
}

function applyStaleFallback(saved, netflixId, err, nowMs) {
  const withinRetention =
    saved &&
    (saved.status === "rated" || saved.status === "not_rated") &&
    Number.isFinite(saved.savedAt) &&
    nowMs - saved.savedAt < STALE_RETENTION_MS;
  if (withinRetention) {
    return { ...saved, stale: true, refreshError: { source: err.source, code: err.code } };
  }
  return toFailureResult(netflixId, err);
}

export function createResolver({
  clients,
  store,
  now = () => Date.now(),
  maxConcurrent = DEFAULT_CONCURRENCY,
}) {
  const inFlight = new Map();
  const limit = createConcurrencyLimiter(maxConcurrent);
  // Tiles being re-checked because they were opened; these always ask MDBList again.
  const rechecking = new Set();

  async function fetchRatingForMeta(netflixId, meta, mdblistKey) {
    if (!meta.tmdbId || !meta.mediaType) {
      const entry = buildNotRated(netflixId, meta, meta.imdbId || null, now());
      await store.saveRating(netflixId, entry);
      return entry;
    }
    // The same film or series on another site (or another tile) reuses what is already saved.
    const sharedKey = `tmdb:${meta.mediaType}:${meta.tmdbId}`;
    const shared = await store.getSavedRating(sharedKey);
    // A big view reuses only an answer that some big view has already confirmed.
    const confirmed = now() - (shared?.verifiedAt || 0) <= RECHECK_ON_OPEN_MS;
    if (isSavedEntryFresh(shared, now()) && (confirmed || !rechecking.has(netflixId))) {
      const reused = { ...shared, netflixId };
      await store.saveRating(netflixId, reused);
      return reused;
    }
    const mdblistRes = await clients.fetchMdblistByTmdbId(meta.mediaType, meta.tmdbId, mdblistKey);
    if (!mdblistRes.ok) return { error: mdblistRes };
    const imdbId = mdblistRes.imdbId || meta.imdbId || null;
    const entry = mdblistRes.rating
      ? buildRated(netflixId, meta, imdbId, mdblistRes.rating, now())
      : buildNotRated(netflixId, meta, imdbId, now());
    entry.sharedKey = sharedKey;
    await store.saveRating(netflixId, entry);
    await store.saveRating(sharedKey, entry);
    return entry;
  }

  // Same-name titles: the one sharing the most cast members with Netflix's list wins, if only one does.
  async function pickByCast(pool, cast, tmdbKey, minShared = 1) {
    const wanted = new Set(cast.map((name) => name.toLowerCase()));
    const scored = await Promise.all(
      pool.slice(0, 5).map(async (candidate) => {
        const res = await clients.fetchTmdbCast(candidate.mediaType, candidate.tmdbId, tmdbKey);
        const shared = res.ok ? res.names.filter((name) => wanted.has(name.toLowerCase())).length : 0;
        return { candidate, shared };
      })
    );
    scored.sort((a, b) => b.shared - a.shared);
    const [top, second] = scored;
    return top?.shared >= minShared && top.shared > (second?.shared || 0) ? top.candidate : null;
  }

  // Cast settles same-name titles. A differently spelled name needs two shared cast members.
  async function findByCast(query, results, hints, tmdbKey) {
    if (!hints?.cast?.length) return null;
    const exact = exactMatches(query, results, hints);
    if (exact.length > 1) return pickByCast(exact, hints.cast, tmdbKey);
    if (exact.length === 1) return null;
    let loose = looseCandidates(results, hints);
    if (!loose.length && headTitle(query)) {
      const res = await clients.searchTmdbMulti(headTitle(query), tmdbKey);
      loose = res.ok ? looseCandidates(res.results, hints) : [];
    }
    return pickByCast(loose, hints.cast, tmdbKey, 2);
  }

  // The database may file a title under another name, as with "Lost Ladies" for "Laapataa Ladies".
  async function findByOtherName(query, results, hints, tmdbKey) {
    if (exactMatches(query, results, hints).length) return null;
    const wanted = normaliseTitle(query);
    const found = [];
    for (const candidate of looseCandidates(results, hints).slice(0, 3)) {
      const res = await clients.fetchTmdbTitles?.(candidate.mediaType, candidate.tmdbId, tmdbKey);
      if (res?.ok && res.titles.some((name) => normaliseTitle(name) === wanted)) found.push(candidate);
    }
    return found.length === 1 ? found[0] : null;
  }

  // Netflix's language tag picks between same-name titles when only one was made in that language.
  function findByLanguage(title, results, hints) {
    const language = languageOf(title);
    if (!language) return null;
    const own = exactMatches(baseTitle(title), results, hints).filter((c) => c.originalLanguage === language);
    return own.length === 1 ? own[0] : null;
  }

  // Search by year, or deeper for a language tag. A dub's tag matches no original, so all then count.
  async function findNarrowed(title, hints, tmdbKey) {
    const language = languageOf(title) || hints?.language || "";
    if (!language && !hints?.year) return null;
    const query = baseTitle(title);
    const types = hints?.kind === "Series" ? ["tv"] : hints?.kind === "Film" ? ["movie"] : ["movie", "tv"];
    const results = [];
    for (const type of types) {
      // A series shows its newest season's year, so only films can be searched by year.
      const year = type === "movie" ? hints?.year : "";
      for (const page of year ? [1] : [1, 2, 3]) {
        const res = await clients.searchTmdbType?.(type, query, tmdbKey, { year, page });
        if (!res?.ok || !res.results.length) break;
        results.push(...res.results);
      }
    }
    const exact = exactMatches(query, results, hints);
    const own = exact.filter((c) => c.originalLanguage === language);
    const pool = own.length ? own : hints?.year ? exact : [];
    if (pool.length < 2) return pool[0] || null;
    const byCast = hints?.cast?.length ? await pickByCast(pool, hints.cast, tmdbKey) : null;
    return byCast || (pool[0].votes > 0 && pool[0].votes >= 5 * pool[1].votes ? pool[0] : null);
  }

  // Adds results from shorter or re-spelt searches until one of them carries the same name.
  async function widenSearch(query, results, hints, tmdbKey) {
    let all = results;
    for (const variant of queryVariants(query)) {
      if (exactMatches(query, all, hints).length) break;
      const res = await clients.searchTmdbMulti(variant, tmdbKey);
      if (res.ok) all = [...all, ...res.results];
    }
    return all;
  }

  async function resolveBySearch(netflixId, title, settings, hints) {
    const query = baseTitle(title);
    const searchRes = await clients.searchTmdbMulti(query, settings.tmdbKey);
    if (!searchRes.ok) return { error: searchRes };
    searchRes.results = await widenSearch(query, searchRes.results, hints, settings.tmdbKey);
    const sure = findByLanguage(title, searchRes.results, hints) ||
      (await findByOtherName(query, searchRes.results, hints, settings.tmdbKey)) ||
      (await findByCast(query, searchRes.results, hints, settings.tmdbKey));
    if (sure) return fetchRatingForMeta(netflixId, sure, settings.mdblistKey);
    let match = matchTitle(query, searchRes.results, hints);
    const language = languageOf(title);
    if (match.status !== "matched" || (language && match.candidate.originalLanguage !== language)) {
      const found = await findNarrowed(title, hints, settings.tmdbKey);
      if (found) match = { status: "matched", candidate: found };
    }
    if (match.status !== "matched") {
      const entry = {
        status: "unmatched",
        netflixId,
        queryTitle: title,
        candidates: match.candidates,
        rules: HINT_RULES,
        hints: hints || null,
        savedAt: now(),
      };
      await store.saveRating(netflixId, entry);
      return entry;
    }
    return fetchRatingForMeta(netflixId, match.candidate, settings.mdblistKey);
  }

  async function runLookup(netflixId, title, saved, seen) {
    const hints = seen || saved?.hints ? mergeHints(saved?.hints, seen) : undefined;
    const settings = await store.getSettings();
    const missing = checkMissingKey(settings);
    if (missing) return applyStaleFallback(saved, netflixId, missing, now());

    const correction = await store.getCorrection(netflixId);
    const hasTmdbMeta = correction && correction.tmdbId && correction.mediaType;
    const outcome = hasTmdbMeta
      ? await fetchRatingForMeta(netflixId, correction, settings.mdblistKey)
      : await resolveBySearch(netflixId, correction?.title || title, settings, hints);

    if (outcome.error) return applyStaleFallback(saved, netflixId, outcome.error, now());
    if (!hints?.upcoming || outcome.status === "rated") return outcome;
    const entry = { status: "upcoming", netflixId, matchedTitle: outcome.matchedTitle || title, savedAt: now() };
    await store.saveRating(netflixId, entry);
    return entry;
  }

  // A check that can no longer decide must not wipe a rating that still fits what is on screen.
  async function verify(netflixId, title, saved, hints) {
    rechecking.add(netflixId);
    let outcome = await runLookup(netflixId, title, saved, hints).finally(() => rechecking.delete(netflixId));
    const keep = outcome.status === "unmatched" && saved?.status === "rated" && fitsHints(saved, hints);
    if (keep) outcome = saved;
    if (["rated", "not_rated", "upcoming", "unmatched"].includes(outcome.status) && !outcome.stale) {
      outcome = { ...outcome, verifiedAt: now() };
      await store.saveRating(netflixId, outcome);
      if (outcome.sharedKey) await store.saveRating(outcome.sharedKey, outcome);
    }
    return outcome;
  }

  async function lookupTile(netflixId, title, shownHints) {
    const year = yearOf(title);
    const hints = year ? { ...shownHints, year: shownHints?.year || year } : shownHints;
    const saved = await store.getSavedRating(netflixId);
    const opened = Boolean(hints?.opened) && now() - (saved?.verifiedAt || 0) > RECHECK_ON_OPEN_MS;
    if (!opened && isSavedEntryFresh(saved, now()) && !needsRecheck(saved, hints)) return saved;
    const key = `${netflixId}${hints ? `+${JSON.stringify(hints)}` : ""}${opened ? "+open" : ""}`;
    if (inFlight.has(key)) return inFlight.get(key);

    const run = opened ? verify : runLookup;
    const promise = limit(() => run(netflixId, title, saved, hints)).finally(() => {
      inFlight.delete(key);
    });
    inFlight.set(key, promise);
    return promise;
  }

  async function searchCandidates(netflixId, title) {
    const settings = await store.getSettings();
    if (!(settings.tmdbKey || "").trim()) {
      return { ok: false, error: toFailureResult(netflixId, { code: "missing_key", source: "TMDB" }) };
    }
    const res = await clients.searchTmdbMulti(baseTitle(title), settings.tmdbKey);
    if (!res.ok) return { ok: false, error: toFailureResult(netflixId, res) };
    return { ok: true, candidates: rankCandidates(baseTitle(title), res.results) };
  }

  async function pickCandidate(netflixId, candidate) {
    const settings = await store.getSettings();
    const missing = checkMissingKey(settings);
    if (missing) return toFailureResult(netflixId, missing);

    const correction = {
      imdbId: candidate.imdbId || null,
      tmdbId: candidate.tmdbId,
      mediaType: candidate.mediaType,
      title: candidate.title,
      year: candidate.year || "",
      kind: candidate.kind || "Film",
      savedAt: now(),
    };
    await store.saveCorrection(netflixId, correction);

    const outcome = await fetchRatingForMeta(netflixId, correction, settings.mdblistKey);
    if (outcome.error) return toFailureResult(netflixId, outcome.error);
    return outcome;
  }

  return { lookupTile, searchCandidates, pickCandidate };
}

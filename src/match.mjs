const MAX_CANDIDATES = 5;
const VOTE_LEAD_RATIO = 5;

export function normaliseTitle(raw) {
  if (typeof raw !== "string") return "";
  const cleaned = raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{M}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const withoutThe = cleaned.replace(/^the\s+/, "");
  return withoutThe || cleaned;
}

// Indian titles are romanised several ways: "Shanmughi" and "Shanmugi", "Dhoka" and "Dhokha".
export function spellingKey(title) {
  return normaliseTitle(title).replace(/([bdgjkpt])h/g, "$1").replace(/(\p{L})\1+/gu, "$1");
}

// Exact titles first; failing those, the same name spelt differently (long names only).
function sameName(candidates, normQuery) {
  const exact = candidates.filter((c) => isExactTitleMatch(c, normQuery));
  const key = spellingKey(normQuery);
  if (exact.length || key.length < 8) return exact;
  return candidates.filter((c) => spellingKey(c.title) === key || spellingKey(c.originalTitle) === key);
}

function extractYear(dateStr) {
  if (typeof dateStr !== "string") return "";
  const hit = dateStr.match(/^\d{4}/);
  return hit ? hit[0] : "";
}

// Netflix adds edition names that the databases do not list; an edition is the same film.
const EDITION = /[\s:–-]*\(?\b(?:raw (?:and|&) (?:undekha|unseen)|extended (?:cut|edition|version)|director['’]?s cut|uncut version|unrated version)\)?\s*$/i;

// Netflix also tags the audio language, as in "Beast (Tamil)" or "Baahubali (Spanish Version)".
const LANGUAGES = { hindi: "hi", tamil: "ta", telugu: "te", malayalam: "ml", kannada: "kn", bengali: "bn", marathi: "mr", punjabi: "pa", gujarati: "gu", english: "en", spanish: "es", korean: "ko", japanese: "ja" };
const LANGUAGE_TAG = new RegExp(`\\s*\\((${Object.keys(LANGUAGES).join("|")})(?: version)?\\)\\s*$`, "i");

export function languageOf(title) {
  return LANGUAGES[LANGUAGE_TAG.exec(String(title || ""))?.[1]?.toLowerCase()] || "";
}

// Some sites write the release year after the name, as in "Yoddha (2014)".
const YEAR_TAG = /\s*\(((?:19|20)\d{2})\)\s*$/;

export function yearOf(title) {
  return YEAR_TAG.exec(String(title || ""))?.[1] || "";
}

export function baseTitle(title) {
  const bare = String(title || "").replace(YEAR_TAG, "").replace(EDITION, "").replace(LANGUAGE_TAG, "").trim();
  return bare || String(title || "");
}

// "Name - Subtitle" or "Name: Subtitle" without the subtitle, or "" when there is none.
export function headTitle(title) {
  const head = baseTitle(title).split(/\s[-–]\s|:\s/)[0].trim();
  return head === baseTitle(title) ? "" : head;
}

export function looseCandidates(rawResults, hints) {
  return dedupeCandidates(rawResults).filter((c) => fitsHints(c, hints));
}

// Other things to type when the search returns nothing for Netflix's spelling.
export function queryVariants(query) {
  const head = headTitle(query) || query;
  const words = head.split(/\s+/);
  const variants = [query.replace(/([bdgjkpt])h/gi, "$1"), headTitle(query), words.length > 2 ? words.slice(0, -1).join(" ") : ""];
  return [...new Set(variants)].filter((v) => v && v !== query);
}

export function toCandidate(item) {
  if (!item || (item.media_type !== "movie" && item.media_type !== "tv")) {
    return null;
  }
  const isFilm = item.media_type === "movie";
  const title = (isFilm ? item.title : item.name) || "";
  const originalTitle = (isFilm ? item.original_title : item.original_name) || "";
  if (!title && !originalTitle) return null;
  return {
    tmdbId: item.id,
    mediaType: item.media_type,
    kind: isFilm ? "Film" : "Series",
    title: title || originalTitle,
    originalTitle: originalTitle || title,
    year: extractYear(isFilm ? item.release_date : item.first_air_date),
    originalLanguage: item.original_language || "",
    releaseDate: (isFilm ? item.release_date : item.first_air_date) || "",
    votes: Number.isFinite(item.vote_count) ? item.vote_count : 0,
    popularity: Number.isFinite(item.popularity) ? item.popularity : 0,
  };
}

function compareCandidates(a, b) {
  if (b.votes !== a.votes) return b.votes - a.votes;
  return b.popularity - a.popularity;
}

function isExactTitleMatch(candidate, normQuery) {
  return (
    normaliseTitle(candidate.title) === normQuery ||
    normaliseTitle(candidate.originalTitle) === normQuery
  );
}

function dedupeCandidates(items) {
  const seen = new Set();
  const result = [];
  for (const raw of items || []) {
    const candidate = toCandidate(raw);
    if (!candidate) continue;
    const key = `${candidate.mediaType}:${candidate.tmdbId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(candidate);
  }
  return result;
}

function pickPublicFields(candidate) {
  return {
    tmdbId: candidate.tmdbId,
    mediaType: candidate.mediaType,
    kind: candidate.kind,
    title: candidate.title,
    originalTitle: candidate.originalTitle,
    year: candidate.year,
    releaseDate: candidate.releaseDate,
    originalLanguage: candidate.originalLanguage,
    votes: candidate.votes,
  };
}

function buildUnmatched(ordered) {
  return {
    status: "unmatched",
    candidates: ordered.slice(0, MAX_CANDIDATES).map(pickPublicFields),
  };
}

// hints come from Netflix's expanded view. For a series it shows the newest season's year, so
// the first-air year only has to be no later than that.
export function fitsHints(candidate, hints = {}) {
  if (hints.kind && candidate.kind !== hints.kind) return false;
  const shown = Number(hints.year);
  const year = Number(candidate.year);
  if (!shown || !year) return true;
  return candidate.kind === "Film" ? Math.abs(year - shown) <= 1 : year <= shown;
}

export function exactMatches(queryTitle, rawResults, hints) {
  const normQuery = normaliseTitle(queryTitle);
  const exact = sameName(dedupeCandidates(rawResults), normQuery).sort(compareCandidates);
  const fitting = exact.filter((c) => fitsHints(c, hints));
  const pool = fitting.length ? fitting : exact;
  // A one-language site, such as a Bengali one, means that language's film when names collide.
  const own = hints?.language ? pool.filter((c) => c.originalLanguage === hints.language) : [];
  return own.length ? own : pool;
}

export function matchTitle(queryTitle, rawResults, hints) {
  const normQuery = normaliseTitle(queryTitle);
  const candidates = dedupeCandidates(rawResults);
  if (!normQuery) return { status: "unmatched", candidates: [] };

  const exact = exactMatches(queryTitle, rawResults, hints);
  const others = candidates.filter((c) => !exact.some((e) => e.tmdbId === c.tmdbId && e.mediaType === c.mediaType)).sort(compareCandidates);

  if (exact.length === 1) {
    return { status: "matched", candidate: pickPublicFields(exact[0]) };
  }
  if (exact.length > 1) {
    const [top, second] = exact;
    if (top.votes > 0 && top.votes >= VOTE_LEAD_RATIO * second.votes) {
      return { status: "matched", candidate: pickPublicFields(top) };
    }
  }
  return buildUnmatched([...exact, ...others]);
}

export function rankCandidates(queryTitle, rawResults) {
  const normQuery = normaliseTitle(queryTitle);
  const candidates = dedupeCandidates(rawResults);
  if (!normQuery) {
    return candidates.sort(compareCandidates).slice(0, MAX_CANDIDATES).map(pickPublicFields);
  }
  const exact = candidates
    .filter((c) => isExactTitleMatch(c, normQuery))
    .sort(compareCandidates);
  const others = candidates
    .filter((c) => !isExactTitleMatch(c, normQuery))
    .sort(compareCandidates);
  return [...exact, ...others].slice(0, MAX_CANDIDATES).map(pickPublicFields);
}

import test from "node:test";
import assert from "node:assert/strict";
import { normaliseTitle, matchTitle, rankCandidates } from "../src/match.mjs";

function film(id, title, opts = {}) {
  return {
    id,
    media_type: "movie",
    title,
    original_title: opts.originalTitle || title,
    release_date: opts.date || "2023-01-01",
    vote_count: opts.votes ?? 0,
    popularity: opts.popularity ?? 1,
  };
}

function series(id, name, opts = {}) {
  return {
    id,
    media_type: "tv",
    name,
    original_name: opts.originalTitle || name,
    first_air_date: opts.date || "2021-01-01",
    vote_count: opts.votes ?? 0,
    popularity: opts.popularity ?? 1,
  };
}

test("normaliseTitle handles case, accents, punctuation, &/and, and leading the", () => {
  assert.equal(normaliseTitle("Café & Bar!"), "cafe and bar");
  assert.equal(normaliseTitle("The Family Man"), "family man");
  assert.equal(normaliseTitle("Family Man"), "family man");
  assert.equal(normaliseTitle("Rock & Roll"), normaliseTitle("Rock and Roll"));
  assert.equal(normaliseTitle("Lagaan: Once Upon a Time"), "lagaan once upon a time");
  assert.equal(normaliseTitle("The"), "the");
  assert.equal(normaliseTitle("दंगल"), "दंगल");
});

test("matchTitle accepts a single exact match on title or original title", () => {
  const byTitle = matchTitle("The Family Man", [
    series(10, "Family Man", { votes: 0 }),
    film(11, "Family Man Returns", { votes: 500 }),
    { id: 99, media_type: "person", name: "The Family Man" },
  ]);
  assert.equal(byTitle.status, "matched");
  assert.equal(byTitle.candidate.tmdbId, 10);
  assert.equal(byTitle.candidate.kind, "Series");

  const byOriginal = matchTitle("दंगल", [
    film(20, "Dangal", { originalTitle: "दंगल", date: "2016-12-21", votes: 400 }),
  ]);
  assert.equal(byOriginal.status, "matched");
  assert.equal(byOriginal.candidate.title, "Dangal");
  assert.equal(byOriginal.candidate.year, "2016");
  assert.equal(byOriginal.candidate.kind, "Film");
});

test("matchTitle applies the 5x vote lead rule across multiple exact matches", () => {
  const clearLead = matchTitle("Dune", [
    film(1, "Dune", { votes: 500, date: "2021-10-22" }),
    film(2, "Dune", { votes: 100, date: "1984-12-14" }),
  ]);
  assert.equal(clearLead.status, "matched");
  assert.equal(clearLead.candidate.tmdbId, 1);

  const tooClose = matchTitle("Drishyam", [
    film(1, "Drishyam", { votes: 499, date: "2013-12-19" }),
    film(2, "Drishyam", { votes: 100, date: "2015-07-31" }),
  ]);
  assert.equal(tooClose.status, "unmatched");
  assert.equal(tooClose.candidates.length, 2);

  const zeroVotesTie = matchTitle("Echo", [
    film(1, "Echo", { votes: 0 }),
    series(2, "Echo", { votes: 0 }),
  ]);
  assert.equal(zeroVotesTie.status, "unmatched");
});

test("matchTitle never guesses with no exact match and caps candidates at 5", () => {
  const results = [
    film(1, "Alpha One", { votes: 10 }),
    film(2, "Alpha Two", { votes: 90 }),
    film(3, "Alpha Three", { votes: 30 }),
    film(4, "Alpha Four", { votes: 50 }),
    series(5, "Alpha Five", { votes: 70 }),
    film(6, "Alpha Six", { votes: 40 }),
    film(2, "Alpha Two", { votes: 90 }),
  ];
  const unmatched = matchTitle("Alpha", results);
  assert.equal(unmatched.status, "unmatched");
  assert.equal(unmatched.candidates.length, 5);
  assert.deepEqual(
    unmatched.candidates.map((c) => c.tmdbId),
    [2, 5, 4, 6, 3]
  );

  const empty = matchTitle("   ", results);
  assert.equal(empty.status, "unmatched");
  assert.deepEqual(empty.candidates, []);
});

test("rankCandidates puts exact matches first and caps at 5", () => {
  const ranked = rankCandidates("Lagaan", [
    film(1, "Lagaan Making Of", { votes: 900 }),
    film(2, "Lagaan", { votes: 100 }),
    film(3, "Lagaan 2", { votes: 800 }),
    film(4, "Lagaan Stories", { votes: 700 }),
    film(5, "Lagaan Revisited", { votes: 600 }),
    film(6, "Lagaan Live", { votes: 500 }),
  ]);
  assert.equal(ranked.length, 5);
  assert.equal(ranked[0].tmdbId, 2);
});

test("a site's own language settles same-name titles", () => {
  const results = [["en", 9000], ["bn", 40]].map(([lang, votes], i) => ({ media_type: "movie", id: i + 1, title: "Autograph", release_date: "2010-01-01", original_language: lang, vote_count: votes }));
  assert.equal(matchTitle("Autograph", results).candidate.tmdbId, 1);
  assert.equal(matchTitle("Autograph", results, { language: "bn" }).candidate.tmdbId, 2);
  assert.equal(matchTitle("Autograph", results, { language: "ta" }).candidate.tmdbId, 1);
});

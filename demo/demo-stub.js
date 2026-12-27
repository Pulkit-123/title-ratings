(() => {
  const LONG_TITLE =
    "The Extraordinary Journey of the Reluctant Detective Who Accidentally Solved the Midnight Mystery on the Mumbai Express";

  const DEMO_RESULTS = {
    "101": {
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
      metascore: "76",
      letterboxd: "4.2",
      stale: false,
    },
    "102": {
      status: "rated",
      netflixId: "102",
      matchedTitle: "The Family Man",
      year: "2019",
      kind: "Series",
      imdbId: "tt9544034",
      imdbRating: "8.7",
      imdbVotes: "101,450",
      rt: null,
      rtAudience: "94%",
      metascore: null,
      letterboxd: null,
      stale: false,
    },
    "103": {
      status: "rated",
      netflixId: "103",
      matchedTitle: LONG_TITLE,
      year: "2025",
      kind: "Film",
      imdbId: "tt9990001",
      imdbRating: "7.6",
      imdbVotes: "12,340",
      rt: "82%",
      rtAudience: "79%",
      metascore: "68",
      letterboxd: "3.7",
      stale: false,
    },
    "104": {
      status: "rated",
      netflixId: "104",
      matchedTitle: "Tumbbad",
      year: "2018",
      kind: "Film",
      imdbId: "tt8239946",
      imdbRating: "8.2",
      imdbVotes: "67,890",
      rt: "88%",
      rtAudience: "92%",
      metascore: null,
      letterboxd: "4.0",
      stale: true,
      refreshError: { source: "MDBList", code: "daily_limit" },
    },
    "105": null, // stays loading (three static dots)
    "106": {
      status: "not_rated",
      netflixId: "106",
      matchedTitle: "Monsoon Letter",
      year: "2026",
      kind: "Film",
      imdbId: "tt9990006",
    },
    "107": {
      status: "unmatched",
      netflixId: "107",
      queryTitle: "Drishyam",
      candidates: [
        { tmdbId: 1, mediaType: "movie", kind: "Film", title: "Drishyam", year: "2013", votes: 420 },
        { tmdbId: 2, mediaType: "movie", kind: "Film", title: "Drishyam", year: "2015", votes: 390 },
        { tmdbId: 3, mediaType: "movie", kind: "Film", title: "Drishyam", year: "2014", votes: 85 },
        { tmdbId: 4, mediaType: "tv", kind: "Series", title: "Drishyam Files", year: "2024", votes: 21 },
        { tmdbId: 5, mediaType: "movie", kind: "Film", title: "Drishyam 2", year: "2021", votes: 310 },
      ],
    },
    "108": {
      status: "setup_required",
      netflixId: "108",
      source: "MDBList",
      reason: "missing_key",
    },
    "109": {
      status: "retry_later",
      netflixId: "109",
      source: "MDBList",
      reason: "daily_limit",
    },
    "110": {
      status: "retry_later",
      netflixId: "110",
      source: "TMDB",
      reason: "offline",
    },
  };

  const PICKED_RATINGS = {
    1: { imdbRating: "8.3", imdbVotes: "45,100", rt: "91%", rtAudience: "93%", metascore: null, letterboxd: "4.0" },
    2: { imdbRating: "8.2", imdbVotes: "97,400", rt: "84%", rtAudience: "89%", metascore: null, letterboxd: "3.8" },
    3: { imdbRating: "7.8", imdbVotes: "4,210", rt: null, rtAudience: null, metascore: null, letterboxd: "3.5" },
    4: { imdbRating: "7.2", imdbVotes: "1,120", rt: null, rtAudience: null, metascore: null, letterboxd: null },
    5: { imdbRating: "8.4", imdbVotes: "39,800", rt: "89%", rtAudience: "91%", metascore: null, letterboxd: "3.9" },
  };

  const ALT_CANDIDATES = [
    { tmdbId: 1, mediaType: "movie", kind: "Film", title: "Alternate Cut", year: "2022", votes: 540 },
    { tmdbId: 2, mediaType: "tv", kind: "Series", title: "Original Series", year: "2019", votes: 220 },
    { tmdbId: 3, mediaType: "movie", kind: "Film", title: "Director Edition", year: "2024", votes: 48 },
  ];

  function handleDemoMessage(msg, sendResponse) {
    if (msg.type === "getEnabled") {
      sendResponse({ enabled: true });
      return;
    }
    if (msg.type === "lookupTile") {
      const entry = DEMO_RESULTS[msg.netflixId];
      if (entry === null) return; // keep loading state visible for screenshots
      setTimeout(() => sendResponse(entry || DEMO_RESULTS["101"]), 40);
      return;
    }
    if (msg.type === "searchCandidates") {
      const list = DEMO_RESULTS[msg.netflixId]?.candidates || ALT_CANDIDATES;
      setTimeout(() => sendResponse({ ok: true, candidates: list }), 80);
      return;
    }
    if (msg.type === "pickCandidate") {
      const score = PICKED_RATINGS[msg.candidate.tmdbId] || PICKED_RATINGS[1];
      setTimeout(() => {
        sendResponse({
          status: "rated",
          netflixId: msg.netflixId,
          matchedTitle: msg.candidate.title,
          year: msg.candidate.year,
          kind: msg.candidate.kind,
          imdbId: `tt100000${msg.candidate.tmdbId}`,
          ...score,
          stale: false,
        });
      }, 60);
      return;
    }
    if (msg.type === "openOptions") {
      window.location.href = msg.hash === "about" ? "./options.html#about" : "./options.html";
      sendResponse({ ok: true });
      return;
    }
    sendResponse({ ok: false });
  }

  window.chrome = {
    runtime: {
      lastError: null,
      sendMessage: handleDemoMessage,
    },
    storage: {
      onChanged: {
        addListener() {},
      },
    },
  };
})();

// What the badge on a tile shows and says. Loaded before content.js.
(() => {
  const ARIA_BY_STATUS = { loading: "Looking up rating", not_rated: "Not rated yet. Open details.", upcoming: "Not out yet. Open details.", unmatched: "No confident match. Choose a title.", setup_required: "Set up API keys.", retry_later: "Retry later. Open details." };
  const MUTED_TEXT = { not_rated: "No score", upcoming: "Not out yet" };

  // "22,431" reads as "22K". Small tiles leave it out.
  function shortCount(votes) {
    const n = Number(String(votes).replace(/\D/g, ""));
    return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: n < 10000 ? 1 : 0 }).format(n);
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  }

  function buildAriaLabel(state, title) {
    const prefix = title ? `${title}: ` : "";
    const status = state?.status || "loading";
    if (status === "rated") {
      const parts = [state.imdbRating && `IMDb ${state.imdbRating}`, state.rt && `Rotten Tomatoes ${state.rt}`, state.rtAudience && `RT audience ${state.rtAudience}`, state.metascore && `Metacritic ${state.metascore}`, state.letterboxd && `Letterboxd ${state.letterboxd}`, state.mal && `MyAnimeList ${state.mal}`].filter(Boolean);
      return `${prefix}${parts.join(", ")}. Open rating details.`;
    }
    return `${prefix}${ARIA_BY_STATUS[status] || ARIA_BY_STATUS.retry_later}`;
  }

  // Numbers only, to cover little artwork; names are in the card and aria-label.
  function renderRatedBadge(button, state) {
    button.classList.add("nro-badge-rated");
    // Big views have room for vote counts. Anime shows MyAnimeList, in place of RT on small tiles.
    const large = button.parentElement?.classList.contains("nro-large");
    const full = button.parentElement?.classList.contains("nro-full");
    const count = (votes) => (large && votes ? ` (${shortCount(votes)})` : "");
    if (state.imdbRating) button.append(el("span", "nro-seg nro-seg-imdb", `${state.imdbRating}${count(state.imdbVotes)}`));
    // With no critic score, show the audience score in an outlined segment so the two are not confused.
    const rtText = large || !state.mal ? state.rt || state.rtAudience : null;
    if (rtText) button.append(el("span", `nro-seg ${state.rt ? "nro-seg-rt" : "nro-seg-aud"}`, rtText + count(state.votes?.[state.rt ? "rt" : "rtAudience"])));
    if (full && state.rt && state.rtAudience) button.append(el("span", "nro-seg nro-seg-aud", state.rtAudience + count(state.votes?.rtAudience)));
    if (state.mal) button.append(el("span", "nro-seg nro-seg-mal", `${state.mal}${count(state.malVotes)}`));
    if (full) {
      const more = [["Metacritic", state.metascore, "metascore"], ["Letterboxd", state.letterboxd && `${state.letterboxd}/5`, "letterboxd"],
        ["Trakt", state.trakt, "trakt"], ["TMDB", state.tmdb, "tmdb"], ["Ebert", state.ebert, "ebert"]];
      for (const [label, value, key] of more) if (value) button.append(el("span", "nro-seg nro-seg-more", `${label} ${value}${count(state.votes?.[key])}`));
      return;
    }
    if (state.imdbRating || rtText || state.mal) return;
    const fallback = (state.metascore && `MC ${state.metascore}`) || (state.letterboxd && `LB ${state.letterboxd}`);
    if (fallback) button.append(el("span", "nro-seg", fallback));
  }

  function renderBadgeContent(button, state) {
    button.className = "nro-badge";
    button.replaceChildren();
    const s = state?.status || "loading";
    if (s === "loading") { button.classList.add("nro-badge-muted"); button.append(el("span", "nro-dots", "···")); return; }
    if (s === "setup_required") { button.classList.add("nro-badge-setup"); button.textContent = "Set up"; return; }
    if (s === "retry_later") { button.classList.add("nro-badge-retry"); button.textContent = "Retry"; return; }
    if (s !== "rated") { button.classList.add("nro-badge-muted"); button.textContent = MUTED_TEXT[s] || "?"; return; }
    renderRatedBadge(button, state);
  }

  globalThis.nroBadge = { render: renderBadgeContent, label: buildAriaLabel };
})();

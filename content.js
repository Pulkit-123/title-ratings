(() => {
  if (window.__NRO_LOADED__) return;
  window.__NRO_LOADED__ = true;

  const LAYOUT_NOTICE_DELAY_MS = 10000;
  // Error and empty pages hold a logo or two; a page of titles holds many pictures.
  const CATALOGUE_MIN_IMAGES = 8;
  const CARD_CLOSE_DELAY_MS = 140;
  const SCAN_DEBOUNCE_MS = 160;
  const REASON_LABELS = { missing_key: "key missing", invalid_key: "key rejected", daily_limit: "daily limit reached", rate_limit: "rate limit reached", offline: "offline", source_down: "unavailable" };

  const { render: renderBadgeContent, label: buildAriaLabel } = globalThis.nroBadge;
  const tileRecords = new Map();
  let extensionEnabled = true, lastUrl = location.href, noticeTimer = null, noticeDismissedForUrl = null;
  let noticeEl = null, scanTimer = null, mutationObserver = null, intersectionObserver = null;
  let activeCard = null, closeTimer = null, suppressFocusButton = null, cardIdCounter = 0;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function sendMessage(payload) {
    return new Promise((resolve) => {
      if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) {
        resolve({ status: "retry_later", source: "Extension", reason: "offline" });
        return;
      }
      try {
        chrome.runtime.sendMessage(payload, (response) => {
          const failed = chrome.runtime.lastError || !response;
          resolve(failed ? { status: "retry_later", source: "Extension", reason: "offline" } : response);
        });
      } catch {
        resolve({ status: "retry_later", source: "Extension", reason: "offline" });
      }
    });
  }

  const stopBubble = (event) => event.stopPropagation();
  const stopClick = (event) => { event.preventDefault(); event.stopPropagation(); };
  const formatMeta = (year, kind) => [year, kind].filter(Boolean).join(" · ");
  const buildGoogleSearchUrl = (title, year) =>
    `https://www.google.com/search?q=${encodeURIComponent([title || "", year || "", "IMDb"].filter(Boolean).join(" "))}`;

  function appendHeader(card, title, metaText) {
    card.append(el("h3", "nro-card-title", title));
    if (metaText) card.append(el("p", "nro-card-meta", metaText));
  }

  function appendActions(card, ...items) {
    const actions = el("div", "nro-card-actions");
    actions.append(...items);
    card.append(actions);
  }

  function extLink(className, text, href) {
    const link = el("a", className, text);
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.addEventListener("click", stopBubble);
    return link;
  }

  function appendCredit(card) {
    const p = el("p", "nro-card-credit");
    p.append(extLink("nro-credit-link", "Data via MDBList", "https://mdblist.com"));
    card.append(p);
  }

  function addScoreRow(container, label, value, votes, isImdb) {
    const row = el("div", "nro-score-row");
    row.append(el("span", isImdb ? "nro-score-source nro-score-source-imdb" : "nro-score-source", label));
    const valNode = el("span", "nro-score-value", value);
    if (votes) valNode.append(document.createTextNode(" "), el("span", "nro-score-votes", `(${votes} votes)`));
    row.append(valNode);
    container.append(row);
  }

  const createGoogleLink = (title, year) => extLink("nro-action-link", "Search Google", buildGoogleSearchUrl(title, year));

  function createWrongTitleButton(record) {
    const btn = el("button", "nro-action-btn", "Wrong title?");
    btn.type = "button";
    btn.addEventListener("click", (event) => { stopClick(event); openCandidatePicker(record); });
    return btn;
  }

  function renderCandidateList(candidates, record) {
    const list = el("ul", "nro-candidate-list");
    for (const candidate of candidates) {
      const btn = el("button", "nro-candidate-btn");
      btn.type = "button";
      btn.append(el("span", "nro-candidate-name", candidate.title));
      const meta = formatMeta(candidate.year, candidate.kind);
      if (meta) btn.append(el("span", "nro-candidate-meta", meta));
      btn.addEventListener("click", (event) => { stopClick(event); chooseCandidate(record, candidate); });
      const li = el("li");
      li.append(btn);
      list.append(li);
    }
    return list;
  }

  function renderRatedCard(card, record, state) {
    appendHeader(card, state.matchedTitle || record.title, formatMeta(state.year, state.kind));
    const scores = el("div", "nro-score-list");
    const v = state.votes || {};
    const rows = [["IMDb", state.imdbRating, state.imdbVotes, true], ["RT critics", state.rt, v.rt], ["RT audience", state.rtAudience, v.rtAudience], ["Metacritic", state.metascore, v.metascore], ["Letterboxd", state.letterboxd, v.letterboxd], ["MyAnimeList", state.mal, state.malVotes]];
    for (const [label, value, votes, isImdb] of rows) if (value) addScoreRow(scores, label, value, votes, isImdb);
    card.append(scores);
    if (state.stale) card.append(el("p", "nro-card-note", "Showing saved rating; refresh failed."));
    appendActions(card, createWrongTitleButton(record), createGoogleLink(state.matchedTitle || record.title, state.year));
    appendCredit(card);
  }

  function renderUnmatchedCard(card, record, state) {
    appendHeader(card, "No confident match", record.title);
    const list = Array.isArray(state.candidates) ? state.candidates : [];
    card.append(el("p", "nro-card-note", list.length ? "Pick the right title:" : "No matching titles found on TMDB."));
    if (list.length) card.append(renderCandidateList(list, record));
    appendActions(card, createGoogleLink(record.title, ""));
  }

  function renderSetupCard(card, _record, state) {
    appendHeader(card, `${state.source || "TMDB"} ${REASON_LABELS[state.reason] || "key missing"}`, "");
    card.append(el("p", "nro-card-note", "Open settings to add and test your free keys."));
    const btn = el("button", "nro-action-btn nro-action-btn-primary", "Open settings");
    btn.type = "button";
    btn.addEventListener("click", (event) => { stopClick(event); sendMessage({ type: "openOptions" }); });
    appendActions(card, btn);
  }

  function renderPickerBody(card, record, picker) {
    appendHeader(card, "Wrong title?", record.title);
    if (picker.loading) { card.append(el("p", "nro-card-note", "Looking up")); return; }
    if (picker.error) {
      card.append(el("p", "nro-card-note", `${picker.error.source || "TMDB"} ${REASON_LABELS[picker.error.reason] || "unavailable"}.`));
      return;
    }
    const list = picker.candidates || [];
    card.append(list.length ? renderCandidateList(list, record) : el("p", "nro-card-note", "No matching titles found on TMDB."));
    appendActions(card, createGoogleLink(record.title, ""));
  }

  const CARD_RENDERERS = {
    loading: (card, record) => appendHeader(card, "Looking up", record.title),
    rated: renderRatedCard,
    not_rated: (card, record, state) => {
      appendHeader(card, state.matchedTitle || record.title, formatMeta(state.year, state.kind));
      card.append(el("p", "nro-card-note", "Not rated yet. Rechecked tomorrow."));
      appendActions(card, createWrongTitleButton(record), createGoogleLink(state.matchedTitle || record.title, state.year));
      appendCredit(card);
    },
    upcoming: (card, record, state) => {
      appendHeader(card, state.matchedTitle || record.title, "");
      card.append(el("p", "nro-card-note", "Not out yet. Rechecked tomorrow."));
      appendActions(card, createGoogleLink(state.matchedTitle || record.title, ""));
    },
    unmatched: renderUnmatchedCard,
    setup_required: renderSetupCard,
    retry_later: (card, _record, state) => {
      appendHeader(card, `${state.source || "Source"} ${REASON_LABELS[state.reason] || "unavailable"}`, "");
      const reset = new Date(new Date().setUTCHours(24, 0, 0, 0)).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      card.append(el("p", "nro-card-note", state.reason === "daily_limit" ? `Saved ratings still show. The limit resets at ${reset}.` : "Saved ratings still show. Retry later."));
    },
  };

  function renderCardBody(card, record) {
    card.replaceChildren();
    if (record.picker) { renderPickerBody(card, record, record.picker); return; }
    const state = record.state || { status: "loading" };
    (CARD_RENDERERS[state.status] || CARD_RENDERERS.retry_later)(card, record, state);
  }

  function positionCard(card, button) {
    const m = 8, r = button.getBoundingClientRect(), cr = card.getBoundingClientRect();
    const left = Math.min(Math.max(r.right - cr.width, m), Math.max(m, window.innerWidth - cr.width - m));
    const below = r.bottom + m;
    const top = below + cr.height <= window.innerHeight - m ? below : Math.max(m, r.top - cr.height - m);
    card.style.left = `${Math.round(left)}px`;
    card.style.top = `${Math.round(top)}px`;
  }

  function cancelCloseTimer() { if (closeTimer) clearTimeout(closeTimer); closeTimer = null; }
  function scheduleCloseCard() {
    cancelCloseTimer();
    closeTimer = setTimeout(() => { if (activeCard && !activeCard.pinned) closeCard(false); }, CARD_CLOSE_DELAY_MS);
  }

  function closeCard(restoreFocus) {
    cancelCloseTimer();
    if (!activeCard) return;
    const { card, record } = activeCard;
    record.button.setAttribute("aria-expanded", "false");
    record.button.removeAttribute("aria-controls");
    record.picker = null;
    card.remove();
    activeCard = null;
    if (restoreFocus && record.button.isConnected) { suppressFocusButton = record.button; record.button.focus(); }
  }

  function handleFocusOut(record, event) {
    if (!activeCard || activeCard.record !== record || activeCard.pinned) return;
    const next = event.relatedTarget;
    if (next && (activeCard.card.contains(next) || record.root.contains(next))) return;
    closeCard(false);
  }

  function openCard(record, pinned) {
    cancelCloseTimer();
    if (activeCard?.record === record) {
      if (pinned) activeCard.pinned = true;
      renderCardBody(activeCard.card, record);
      positionCard(activeCard.card, record.button);
      return;
    }
    closeCard(false);
    const card = el("div", "nro-card-portal");
    card.id = `nro-card-${++cardIdCounter}`;
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-label", `${record.title} rating details`);
    ["pointerdown", "mousedown", "click"].forEach((t) => card.addEventListener(t, stopBubble));
    card.addEventListener("mouseenter", cancelCloseTimer);
    card.addEventListener("mouseleave", () => { if (activeCard && !activeCard.pinned) scheduleCloseCard(); });
    card.addEventListener("focusout", (event) => handleFocusOut(record, event));
    renderCardBody(card, record);
    document.body.append(card);
    positionCard(card, record.button);
    record.button.setAttribute("aria-expanded", "true");
    record.button.setAttribute("aria-controls", card.id);
    activeCard = { card, record, pinned: Boolean(pinned) };
  }

  function applyState(record, state) {
    record.state = state;
    if (state && state.status !== "loading") record.settledState = state;
    renderBadgeContent(record.button, state);
    record.button.setAttribute("aria-label", buildAriaLabel(state, record.title));
    if (activeCard?.record === record) {
      renderCardBody(activeCard.card, record);
      positionCard(activeCard.card, record.button);
    }
  }

  async function openCandidatePicker(record) {
    record.picker = { loading: true, candidates: [], error: null };
    openCard(record, true);
    const res = await sendMessage({ type: "searchCandidates", netflixId: record.netflixId, title: record.title });
    if (activeCard?.record !== record) return;
    record.picker = res.ok
      ? { loading: false, candidates: res.candidates || [], error: null }
      : { loading: false, candidates: [], error: res.error || { source: "TMDB", reason: "source_down" } };
    renderCardBody(activeCard.card, record);
    positionCard(activeCard.card, record.button);
  }

  async function chooseCandidate(record, candidate) {
    const token = ++record.requestToken;
    record.picker = null;
    applyState(record, { status: "loading" });
    const result = await sendMessage({ type: "pickCandidate", netflixId: record.netflixId, title: record.title, candidate });
    if (record.requestToken !== token || !record.root.isConnected) return;
    applyState(record, result);
    shareResult(record, result);
  }

  // A title settled in one place (say the expanded view) updates its small tiles too.
  function shareResult(source, result) {
    if (!["rated", "not_rated", "upcoming"].includes(result?.status)) return;
    for (const record of tileRecords.values()) {
      if (record !== source && record.netflixId === source.netflixId) applyState(record, result);
    }
  }

  async function startLookup(record) {
    if (record.lookupStarted || !extensionEnabled) return;
    record.lookupStarted = true;
    const token = ++record.requestToken;
    if (record.state?.status !== "loading") applyState(record, { status: "loading" });
    const reply = await sendMessage({ type: "lookupTile", netflixId: record.netflixId, title: record.title, hints: record.hints });
    // A crashed lookup answers without a status; it must not leave the loading dots for good.
    const result = reply?.status ? reply : { status: "retry_later", source: "Extension", reason: reply?.code };
    if (record.requestToken === token && record.root.isConnected && tileRecords.get(record.host) === record) {
      applyState(record, result);
      shareResult(record, result);
      // Try again the next time the tile scrolls into view; the background pauses after limits.
      if (result.status === "retry_later") record.lookupStarted = false;
    }
  }

  function unmountTile(host) {
    const record = tileRecords.get(host);
    if (!record) return;
    if (activeCard?.record === record) closeCard(false);
    intersectionObserver?.unobserve(host);
    record.root.remove();
    host.removeAttribute("data-nro-id");
    tileRecords.delete(host);
  }

  function bindBadgeEvents(record) {
    const { button, root } = record;
    ["pointerdown", "mousedown"].forEach((t) => root.addEventListener(t, stopBubble));
    root.addEventListener("click", stopClick);
    button.addEventListener("mouseenter", () => openCard(record, false)); button.addEventListener("mouseleave", scheduleCloseCard);
    button.addEventListener("focusout", (event) => handleFocusOut(record, event));
    button.addEventListener("focus", () => { if (suppressFocusButton === button) { suppressFocusButton = null; return; } openCard(record, false); });
    button.addEventListener("click", (event) => {
      stopClick(event);
      if (record.state?.status === "setup_required") sendMessage({ type: "openOptions" });
      else if (activeCard?.record === record && activeCard.pinned) closeCard(true);
      else openCard(record, true);
    });
  }

  function ensureIntersectionObserver() {
    if (intersectionObserver) return intersectionObserver;
    intersectionObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const record = tileRecords.get(entry.target);
        if (!record) continue;
        intersectionObserver.unobserve(entry.target);
        startLookup(record);
      }
    }, { rootMargin: "200px 0px" });
    return intersectionObserver;
  }

  function mountTile(host, netflixId, title, place, hints) {
    const existing = tileRecords.get(host);
    if (existing && existing.netflixId === netflixId && existing.title === title && existing.hintKey === JSON.stringify(hints) && existing.root.isConnected) return;
    if (existing) unmountTile(host);
    if (getComputedStyle(host).position === "static") host.classList.add("nro-host");
    const root = el("div", place ? `nro-root ${place}` : "nro-root");
    root.dataset.nroId = netflixId;
    const button = el("button", "nro-badge nro-badge-muted");
    button.type = "button";
    button.setAttribute("aria-expanded", "false");
    root.append(button);
    host.dataset.nroId = netflixId;
    host.append(root);
    const record = { host, root, button, netflixId, title, hints, hintKey: JSON.stringify(hints), state: { status: "loading" }, settledState: null, picker: null, lookupStarted: false, requestToken: 0 };
    bindBadgeEvents(record);
    tileRecords.set(host, record);
    applyState(record, { status: "loading" });
    ensureIntersectionObserver().observe(host);
  }

  function removeNotice() { if (noticeTimer) clearTimeout(noticeTimer); noticeTimer = null; noticeEl?.remove(); noticeEl = null; }

  function showNotice() {
    if (noticeEl || noticeDismissedForUrl === location.href) return;
    const box = el("div", "nro-notice");
    box.setAttribute("role", "status");
    box.append(el("span", "", "Cannot read titles on this page. The site's layout may have changed."));
    const dismiss = el("button", "nro-notice-dismiss", "Dismiss");
    dismiss.type = "button";
    dismiss.setAttribute("aria-label", "Dismiss notice");
    dismiss.addEventListener("click", (event) => { stopClick(event); noticeDismissedForUrl = location.href; removeNotice(); });
    box.append(dismiss);
    document.body.append(box);
    noticeEl = box;
  }

  function updateNoticeState(tileCount) {
    if (tileCount > 0 || !extensionEnabled || !globalThis.nroSite.isBrowsePage(location.pathname)) { removeNotice(); return; }
    if (!noticeTimer && !noticeEl && noticeDismissedForUrl !== location.href) {
      noticeTimer = setTimeout(() => {
        noticeTimer = null;
        if (extensionEnabled && globalThis.nroSite.isBrowsePage(location.pathname) && tileRecords.size === 0 && document.images?.length >= CATALOGUE_MIN_IMAGES) showNotice();
      }, LAYOUT_NOTICE_DELAY_MS);
    }
  }

  function scanTiles() {
    if (location.href !== lastUrl) { lastUrl = location.href; removeNotice(); closeCard(false); }
    for (const host of Array.from(tileRecords.keys())) if (!host.isConnected) unmountTile(host);
    if (!extensionEnabled) return;
    for (const { host, netflixId, title, place, hints } of globalThis.nroSite.surfaces()) mountTile(host, netflixId, title, place, hints);
    updateNoticeState(tileRecords.size);
  }

  function scheduleScan() { if (!scanTimer) scanTimer = setTimeout(() => { scanTimer = null; scanTiles(); }, SCAN_DEBOUNCE_MS); }
  function clearAllBadges() { closeCard(false); removeNotice(); for (const host of Array.from(tileRecords.keys())) unmountTile(host); }

  function refreshAllTiles() {
    const observer = ensureIntersectionObserver();
    for (const record of tileRecords.values()) {
      record.lookupStarted = false;
      record.requestToken += 1;
      // Keep the prior settled badge on offscreen tiles until IntersectionObserver fires again.
      if (record.state?.status === "loading" && record.settledState) applyState(record, record.settledState);
      observer.unobserve(record.host);
      observer.observe(record.host);
    }
  }

  function handleStorageChange(changes, areaName) {
    if (areaName !== "local") return;
    let shouldRefresh = false;
    if (changes.settings) {
      const next = changes.settings.newValue || {}, prev = changes.settings.oldValue || {};
      extensionEnabled = typeof next.enabled === "boolean" ? next.enabled : true;
      if (!extensionEnabled) { clearAllBadges(); return; }
      shouldRefresh = prev.tmdbKey !== next.tmdbKey || prev.mdblistKey !== next.mdblistKey;
      if (!shouldRefresh) scanTiles();
      else if (tileRecords.size === 0) { scanTiles(); shouldRefresh = false; }
    }
    if (changes.ratingsClearedAt) shouldRefresh = true;
    if (shouldRefresh && extensionEnabled) refreshAllTiles();
  }

  function startObserving() {
    if (mutationObserver) return;
    mutationObserver = new MutationObserver(scheduleScan);
    mutationObserver.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-nro-title"] });
    const reposition = () => activeCard && positionCard(activeCard.card, activeCard.record.button);
    window.addEventListener("popstate", scheduleScan);
    window.addEventListener("scroll", reposition, { passive: true });
    window.addEventListener("resize", reposition);
    document.addEventListener("keydown", (event) => { if (event.key === "Escape" && activeCard) { event.stopPropagation(); closeCard(true); } });
    document.addEventListener("click", (event) => {
      if (activeCard && !activeCard.card.contains(event.target) && !activeCard.record.root.contains(event.target)) closeCard(false);
    });
  }

  async function init() {
    const res = await sendMessage({ type: "getEnabled" });
    extensionEnabled = typeof res.enabled === "boolean" ? res.enabled : true;
    startObserving();
    chrome?.storage?.onChanged?.addListener(handleStorageChange);
    if (extensionEnabled) scanTiles();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

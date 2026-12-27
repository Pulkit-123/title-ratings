// Where Netflix (2026 layout) keeps titles. Loaded before content.js, which mounts the badges.
(() => {
  // Current cards link to ?jbv=ID; episode cards are skipped because their label is the episode name.
  const TILE_LINK_SELECTOR = 'a[data-uia$="-card"]:not([data-uia="episodic-card"])[href*="jbv="], a[href*="/watch/"], a[href*="/title/"]';
  const TILE_HOST_SELECTOR = '.slider-item, .title-card-container, .title-card, [data-uia*="title-card"]';
  const IGNORED_LABELS = new Set(["play", "more info", "resume", "watch now", "preview"]);

  function cleanLabel(raw) {
    const trimmed = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
    return !trimmed || IGNORED_LABELS.has(trimmed.toLowerCase()) ? "" : trimmed;
  }

  function extractTileTitle(link, host) {
    for (const raw of [link.getAttribute("aria-label"), host.querySelector(".fallback-text")?.textContent, host.querySelector("img[alt]")?.getAttribute("alt"), host.getAttribute("aria-label")]) {
      const cleaned = cleanLabel(raw);
      if (cleaned) return cleaned;
    }
    return "";
  }

  function resolveTileHost(link) {
    const candidate = link.closest(TILE_HOST_SELECTOR) || link.parentElement;
    if (!candidate) return null;
    const anchor = candidate.closest("a");
    const host = anchor ? anchor.parentElement : candidate;
    return host && !host.closest("a") ? host : null;
  }

  const idFromHref = (href) => {
    const url = new URL(href || "", "https://www.netflix.com");
    return url.searchParams.get("jbv") || /\/(?:watch|title)\/(\d+)/.exec(url.pathname)?.[1] || "";
  };

  // Year, film/series and cast as the expanded views print them; used to tell same-name titles apart.
  function hintsFrom(meta, castLine) {
    const year = /(?:19|20)\d\d/.exec(meta)?.[0] || "";
    let kind = "";
    if (/Season|Episode|Series/.test(meta)) kind = "Series";
    else if (/Film|\dh |\d+m(?![a-z])/.test(meta)) kind = "Film";
    const cast = (castLine || "").replace(/^Cast:/, "").split(",").map((n) => n.trim()).filter((n) => n && n !== "more");
    return year || kind || cast.length ? { year, kind, cast } : undefined;
  }

  const textOf = (root, uia) => root.querySelector(`[data-uia="${uia}"]`)?.textContent || "";

  // The banner and the two pop-ups have no tile link, so each needs its own title and ID.
  function banner() {
    const host = document.querySelector('[data-uia="billboard"]');
    if (!host) return null;
    const alt = host.querySelector('[data-uia="billboard-title"] img')?.getAttribute("alt") || "";
    const title = host.getAttribute("data-nro-title") || (alt.startsWith("LOGO_") ? "" : alt);
    const netflixId = host.querySelector("[data-videoid]")?.getAttribute("data-videoid") || "";
    const hints = hintsFrom(textOf(host, "billboard-metadata"));
    return title && netflixId ? { host, netflixId, title, hints, place: "nro-at-banner nro-large" } : null;
  }

  function popup(kind, place) {
    const modal = document.querySelector(`[data-uia="modal-motion-container-${kind}"]`);
    const host = modal?.querySelector('[data-uia="previewModal--player_container"]');
    const title = host && [...host.querySelectorAll("img[alt]")].map((img) => img.getAttribute("alt")).find(Boolean);
    if (!title) return null;
    const card = [...document.querySelectorAll('a[data-uia$="-card"]')].find((a) => a.getAttribute("aria-label") === title);
    const fromUrl = kind === "DETAIL_MODAL" ? new URLSearchParams(location.search).get("jbv") : "";
    const netflixId = fromUrl || (card && idFromHref(card.getAttribute("href"))) || "";
    if (!netflixId) return null;
    const meta = textOf(modal, "videoMetadata--container") || textOf(modal, "previewModal--metadatAndControls");
    const castLine = [...modal.querySelectorAll('[data-uia="previewModal--tags-person"]')]
      .map((node) => node.textContent)
      .find((text) => text.startsWith("Cast"));
    let hints = hintsFrom(meta, castLine);
    // Netflix offers "Remind Me" for titles that are still to come.
    if (modal.querySelector('[data-uia*="remind-me"]')) hints = { ...hints, upcoming: true };
    if (kind === "DETAIL_MODAL") hints = { ...hints, opened: true };
    return { host, netflixId, title, place, hints };
  }

  function tiles() {
    const found = new Map();
    for (const link of document.querySelectorAll(TILE_LINK_SELECTOR)) {
      // Links inside the banner and pop-ups are play/episode buttons; they are handled below.
      if (link.closest('[data-uia="billboard"], [data-uia^="modal-motion-container-"]')) continue;
      const netflixId = idFromHref(link.getAttribute("href"));
      const host = netflixId ? resolveTileHost(link) : null;
      if (!host || found.has(host)) continue;
      const title = extractTileTitle(link, host);
      if (title) found.set(host, { host, netflixId, title });
    }
    return [...found.values()];
  }

  const surfaces = () => [...tiles(), banner(), popup("MINI_MODAL", "nro-large"), popup("DETAIL_MODAL", "nro-at-left nro-large nro-full")].filter(Boolean);
  const isBrowsePage = (p) => p === "/" || p.startsWith("/browse") || p.startsWith("/search") || p.startsWith("/latest");

  globalThis.nroSite = { idFromHref, surfaces, isBrowsePage };
})();
